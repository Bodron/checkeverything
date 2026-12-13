import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { readMcpResponse } from "./travel-mcp-client.mjs";
import { kiwiSearchArguments, parseKiwiMcpOffers, searchKiwiMcp } from "./kiwi-mcp-search.mjs";

const tool = JSON.parse(await readFile(new URL("./fixtures/kiwi-search-tool.json",import.meta.url),"utf8"));
const criteria = {origin:"Iași",destination:"București",start:"2027-02-20",end:"2027-02-22",adults:2};
const places = {origin:"IAS",destination:"BUH"};
const leg = (from,to,date) => ({from,to,departureTime:`${date}T14:10:00`,arrivalTime:`${date}T15:20:00`,durationSeconds:4200,stops:0,route:[from,to],segments:[{carrierName:"Tarom",carrier:"RO"}]});
const data = () => ({currency:"RON",passengers:{adults:2,children:0,infants:0},resultsCount:1,itineraries:[{id:"test-itinerary",tripType:"return",price:999,bookingUrl:"https://kiwi.com/u/example",outbound:leg("IAS","OTP",criteria.start),inbound:leg("OTP","IAS",criteria.end)}]});
const signal = () => AbortSignal.timeout(5000);
function mockMcp({tools=[tool],output={structuredContent:data(),isError:false},status}={}) {
  const calls=[];
  const fetchImpl=async(url,request)=>{
    const body=JSON.parse(request.body);calls.push({url,headers:request.headers,body});
    if(status)return new Response("secret upstream body",{status});
    if(body.method==='notifications/initialized')return new Response(null,{status:202});
    const result=body.method==='initialize'?{protocolVersion:'2025-03-26'}:body.method==='tools/list'?{tools}:output;
    return new Response(`event: message\r\ndata: ${JSON.stringify({jsonrpc:'2.0',id:body.id,result})}\r\n\r\n`,{headers:{'Content-Type':'text/event-stream','mcp-session-id':'private-session'}});
  };
  return{calls,fetchImpl};
}

test("Kiwi arguments keep exact dates, adults, economy and zero flexibility",()=>{
  const args=kiwiSearchArguments(criteria,places);
  assert.equal(args.departureDate,"20/02/2027");assert.equal(args.returnDate,"22/02/2027");
  assert.equal(args.departureDateFlexDays,0);assert.equal(args.returnDateFlexDays,0);assert.equal(args.adults,2);assert.equal(args.flyTo,"BUH");
  assert.equal(kiwiSearchArguments({...criteria,end:""},places).returnDate,undefined);
});

test("Kiwi total is not multiplied again, city airports match and unsafe/mismatched offers are rejected",()=>{
  const offers=parseKiwiMcpOffers(data(),criteria,places);
  assert.equal(offers.length,1);assert.equal(offers[0].priceBani,99900);assert.equal(offers[0].currency,"RON");assert.match(offers[0].name,/Tarom/);
  const wrongParty=data();wrongParty.passengers.adults=1;assert.equal(parseKiwiMcpOffers(wrongParty,criteria,places),null);
  const wrongDate=data();wrongDate.itineraries[0].outbound.departureTime='2027-02-21T14:10:00';assert.deepEqual(parseKiwiMcpOffers(wrongDate,criteria,places),[]);
  const wrongAirport=data();wrongAirport.itineraries[0].outbound.to='MAD';assert.deepEqual(parseKiwiMcpOffers(wrongAirport,criteria,places),[]);
  const unsafe=data();unsafe.itineraries[0].bookingUrl='https://kiwi.com.evil.example/u/trip';assert.deepEqual(parseKiwiMcpOffers(unsafe,criteria,places),[]);
});

test("MCP initializes, discovers and calls only the official read-only search tool",async()=>{
  const mock=mockMcp();const result=await searchKiwiMcp(criteria,places,signal(),mock);
  assert.equal(result.offers.length,1);assert.equal(result.access,undefined);
  assert.deepEqual(mock.calls.map(call=>call.body.method),['initialize','notifications/initialized','tools/list','tools/call']);
  assert.ok(mock.calls.every(call=>call.url==='https://mcp.kiwi.com'&&call.headers.Accept.includes('text/event-stream')));
  assert.equal(mock.calls[3].body.params.name,'search-flight');assert.equal(mock.calls[3].body.params.arguments.adults,2);
  assert.equal(mock.calls[3].headers['Mcp-Session-Id'],'private-session');assert.equal(mock.calls[3].headers['MCP-Protocol-Version'],'2025-03-26');
  assert.doesNotMatch(JSON.stringify(result),/private-session/);
});

test("Kiwi one-way search accepts only an outbound leg on the exact date",()=>{
  const oneWay=data();oneWay.itineraries[0].tripType='oneway';delete oneWay.itineraries[0].inbound;
  assert.equal(parseKiwiMcpOffers(oneWay,{...criteria,end:''},places).length,1);
  assert.deepEqual(parseKiwiMcpOffers(oneWay,criteria,places),[]);
});

test("MCP supports content-only JSON, empty searches and rate limits",async()=>{
  const empty=data();empty.itineraries=[];empty.resultsCount=0;
  const mock=mockMcp({output:{content:[{type:'text',text:JSON.stringify(empty)}],isError:false}});
  assert.deepEqual((await searchKiwiMcp(criteria,places,signal(),mock)).offers,[]);
  const limited=mockMcp({status:429});const result=await searchKiwiMcp(criteria,places,signal(),limited);
  assert.equal(result.access,'unreadable');assert.match(result.note,/limita temporară/);assert.equal(limited.calls.length,1);
  assert.doesNotMatch(JSON.stringify(result),/secret upstream body/);
});

test("a changed or non-read-only schema is never called",async()=>{
  const changed=structuredClone(tool);changed.inputSchema.required.push('new_required_field');
  for(const entry of [changed,{...tool,annotations:{readOnlyHint:false}}]){
    const mock=mockMcp({tools:[entry]});const result=await searchKiwiMcp(criteria,places,signal(),mock);
    assert.equal(result.access,'unreadable');assert.ok(mock.calls.every(call=>call.body.method!=='tools/call'));
  }
});

test("SSE handles split UTF-8 data and progress events without waiting for connection close",async()=>{
  const raw=': keepalive\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\ndata: {"jsonrpc":"2.0","id":7,"result":{"name":"Iași"}}\r\n\r\n';
  const bytes=new TextEncoder().encode(raw);let cancelled=false;
  const stream=new ReadableStream({start(controller){for(let i=0;i<bytes.length;i+=3)controller.enqueue(bytes.slice(i,i+3));},cancel(){cancelled=true;}});
  assert.equal((await readMcpResponse(new Response(stream,{headers:{'Content-Type':'text/event-stream'}}),7)).result.name,'Iași');
  assert.equal(cancelled,true);
});
