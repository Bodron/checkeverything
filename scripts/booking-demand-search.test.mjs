import assert from "node:assert/strict";
import test from "node:test";
import { bookingDemandConfig, parseBookingDemandOffers, searchBookingDemand } from "./booking-demand-search.mjs";

const criteria={destination:"Brașov",origin:"",start:"2027-02-20",end:"2027-02-22",adults:2};
const config={key:"test-key-never-log",affiliateId:"001234",country:"ro",sandbox:false};
const destinations={data:[{type:"city",id:"-1153613",name:{ro:"Brașov"},location:{city:-1153613,country:"ro",country_name:{ro:"România"}}}]};
const quotes={data:[{id:123,currency:{booker:"RON",accommodation:"EUR"},price:{base:{booker_currency:1200},display:{booker_currency:1300},total:{booker_currency:1400.50}},url:"https://www.booking.com/hotel/ro/stay.html?aid=001234"}]};
const details={data:[{id:123,name:{ro:"Cazare test"},photos:[{main_photo:true,url:{standard:"https://images.example.com/stay.jpg"}}]}]};
function mockApi({status,search=quotes,autocomplete=destinations}={}){
  const calls=[];
  const fetchImpl=async(url,request)=>{
    calls.push({url,request,body:JSON.parse(request.body)});
    if(status)return new Response('private-key-should-never-be-shown',{status});
    return Response.json(url.endsWith('/common/autocomplete')?autocomplete:url.endsWith('/accommodations/search')?search:details);
  };
  return{calls,fetchImpl};
}
const signal=()=>AbortSignal.timeout(5000);

test("Booking partner config requires both credentials, preserving a digit-only affiliate ID",()=>{
  assert.equal(bookingDemandConfig({}),null);
  assert.equal(bookingDemandConfig({BOOKING_DEMAND_API_KEY:'key',BOOKING_AFFILIATE_ID:'invalid'}),null);
  assert.equal(bookingDemandConfig({BOOKING_DEMAND_API_KEY:'key',BOOKING_AFFILIATE_ID:'001234'}).affiliateId,'001234');
});

test("Booking totals include charges, join property metadata and retain returned attribution",()=>{
  const offers=parseBookingDemandOffers(quotes,details,criteria);
  assert.equal(offers.length,1);assert.equal(offers[0].priceBani,140050);assert.equal(offers[0].currency,'RON');
  assert.equal(offers[0].name,'Cazare test');assert.equal(new URL(offers[0].url).searchParams.get('aid'),'001234');
  assert.equal(new URL(offers[0].url).searchParams.get('checkin'),criteria.start);
  assert.equal(new URL(offers[0].url).searchParams.get('group_adults'),'2');
  const missingTotal=structuredClone(quotes);delete missingTotal.data[0].price.total;assert.deepEqual(parseBookingDemandOffers(missingTotal,details,criteria),[]);
  const unsafe=structuredClone(quotes);unsafe.data[0].url='https://booking.com.evil.example/hotel/ro/stay';assert.deepEqual(parseBookingDemandOffers(unsafe,details,criteria),[]);
});

test("Booking uses only official endpoints and sends exact dates, occupancy, currency and server-side credentials",async()=>{
  const mock=mockApi();const result=await searchBookingDemand(criteria,signal(),{config,...mock});
  assert.equal(result.offers.length,1);assert.equal(result.access,undefined);assert.equal(mock.calls.length,3);
  assert.ok(mock.calls.every(call=>call.url.startsWith('https://demandapi.booking.com/3.3/')));
  const body=mock.calls[1].body;
  assert.equal(body.city,-1153613);assert.equal(body.checkin,criteria.start);assert.equal(body.checkout,criteria.end);
  assert.deepEqual(body.guests,{number_of_adults:2,number_of_rooms:1});assert.equal(body.currency,'RON');
  assert.equal(mock.calls[0].request.headers.Authorization,'Bearer test-key-never-log');assert.equal(mock.calls[0].request.headers['X-Affiliate-Id'],'001234');
  assert.doesNotMatch(JSON.stringify(result),/test-key-never-log/);
});

test("Booking does not send requests without credentials or guess between ambiguous destinations",async()=>{
  const mock=mockApi();assert.equal((await searchBookingDemand(criteria,signal(),{config:null,...mock})).access,'login');assert.equal(mock.calls.length,0);
  const ambiguous=mockApi({autocomplete:{data:[destinations.data[0],{...destinations.data[0],id:'999',location:{city:999,country:'us',country_name:{ro:'Statele Unite'}}}]}});
  assert.equal((await searchBookingDemand(criteria,signal(),{config,...ambiguous})).access,'unreadable');assert.equal(ambiguous.calls.length,1);
  const clarified=mockApi({autocomplete:{data:[destinations.data[0],{...destinations.data[0],id:'999',location:{city:999,country:'us',country_name:{ro:'Statele Unite'}}}]}});
  assert.equal((await searchBookingDemand({...criteria,destination:'Brașov, România'},signal(),{config,...clarified})).offers.length,1);
});

test("Booking distinguishes empty inventory, access errors and sandbox prices",async()=>{
  const empty=mockApi({search:{data:[]}});const result=await searchBookingDemand(criteria,signal(),{config,...empty});
  assert.deepEqual(result.offers,[]);assert.equal(result.access,undefined);assert.equal(empty.calls.length,2);
  for(const [status,access]of [[401,'login'],[403,'blocked'],[429,'unreadable']]){
    const mock=mockApi({status});const failure=await searchBookingDemand(criteria,signal(),{config,...mock});
    assert.equal(failure.access,access);assert.equal(mock.calls.length,1);assert.doesNotMatch(JSON.stringify(failure),/private-key|test-key-never-log/);
  }
  const sandbox=mockApi();const testResult=await searchBookingDemand(criteria,signal(),{config:{...config,sandbox:true},...sandbox});
  assert.deepEqual(testResult.offers,[]);assert.match(testResult.note,/producție/);assert.ok(sandbox.calls.every(call=>call.url.startsWith('https://demandapi-sandbox.booking.com/3.3/')));
});
