import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseAsosProducts,endSearchConfig,parseEndProducts} from './custom-fashion-search.mjs';
import {runCustomSearch} from './custom-store.mjs';

const asos={id:'custom-asos',name:'ASOS',url:'https://www.asos.com/'};
const end={id:'custom-end',name:'END.',url:'https://www.endclothing.com/'};
const asosHtml=await readFile(new URL('./fixtures/asos-hoodie.html',import.meta.url),'utf8');
const endData=JSON.parse(await readFile(new URL('./fixtures/end-hoodie.json',import.meta.url),'utf8'));
const config={app_id:'ABCDEFGHIJ',search_api_key:'public-search-fixture',index_prefix:'shopify_',store_currency:'GBP'};
const endHtml=`<script>window.algoliaShopify.config = ${JSON.stringify(config)};</script>`;

test('ASOS: citește cardurile reale, prețul redus, moneda și pagina următoare',()=>{
  const {offers,next}=parseAsosProducts(asosHtml,'https://www.asos.com/search/?q=hoodie',asos);
  assert.equal(offers.length,3);assert.equal(offers[0].priceBani,4800);
  assert.equal(offers[1].priceBani,1600);assert.equal(offers[1].currency,'GBP');
  assert.ok(offers[0].image.startsWith('https://images.asos-media.com/'));
  assert.ok(!offers[0].url.includes('#'));
  assert.equal(next,'https://www.asos.com/search/?page=2&q=hoodie');
});
test('ASOS: exclude prețuri lipsă și linkuri către alte domenii',()=>{
  const html='<li id="product-1"><a href="https://other.example/prd/1"><p class="productDescription_x">Hoodie</p><p aria-label="Price £10.00"></p></a></li><li id="product-2"><a href="/prd/2"><p class="productDescription_x">Hoodie</p></a></li>';
  assert.equal(parseAsosProducts(html,asos.url,asos).offers.length,0);
});
test('ASOS: recuperează fotografiile cardurilor lazy din datele publice ale paginii',async()=>{
  const html=await readFile(new URL('./fixtures/asos-lazy-images.html',import.meta.url),'utf8');
  const {offers}=parseAsosProducts(html,'https://www.asos.com/search/?q=hoodie',asos);
  assert.equal(offers.length,3);
  assert.ok(offers.every(value=>value.image?.startsWith('https://images.asos-media.com/products/')));
  assert.match(offers[1].image,/212115665-1-brown/);
  assert.equal(new URL(offers[1].image).searchParams.get('wid'),'640');
});
test('ASOS: tratează datele paginii ca JSON și respinge adresele de imagini străine',()=>{
  const card='<li id="product-123"><a href="/test/prd/123"><p class="productDescription_x">Hoodie</p><p aria-label="Price £10.00"></p></a></li>';
  const state={search:{products:[{id:123,image:'https://other.example/image.jpg',description:"Men's hoodie"}]}};
  const encoded=JSON.stringify(JSON.stringify(state)).slice(1,-1).replaceAll("'","\\'");
  const {offers}=parseAsosProducts(card+`<script>window.asos.plp._data=JSON.parse('${encoded}');</script>`,asos.url,asos);
  assert.equal(offers.length,1);assert.equal(offers[0].image,null);
  assert.equal(parseAsosProducts(card+"<script>window.asos.plp._data=JSON.parse(makeRequest());</script>",asos.url,asos).offers[0].image,null);
});
test('END: parsează configurația JSON publică fără a executa JavaScript',()=>{
  assert.equal(endSearchConfig(endHtml).index,'shopify_products');
  assert.throws(()=>endSearchConfig(endHtml.replace('ABCDEFGHIJ','evil.example/')));
  assert.throws(()=>endSearchConfig('<script>window.algoliaShopify.config = executeCode();</script>'));
});
test('END: folosește prețul de piață, exclude stocul indisponibil și deduplică variantele',()=>{
  const data=structuredClone(endData),hit=data.results[0].hits[0];
  data.results[0].hits.push({...hit},{...hit,handle:'sold-out',inventory_available:false},{...hit,handle:'invalid-price',market_pricing_gbp:{price:0}},{...hit,handle:'../account'});
  const result=parseEndProducts(data,end,'GBP');
  assert.equal(result.offers.length,2);assert.equal(result.offers[0].priceBani,15500);
  assert.equal(result.offers[0].currency,'GBP');assert.equal(hit.price,0);
  assert.equal(result.offers[0].url,'https://www.endclothing.com/products/picante-tailor-hoodie-p1642-wbk');
});
test('bundle existent: ASOS folosește colectorul dedicat chiar dacă are un șablon generic salvat',async()=>{
  const urls=[];
  const io={fetch:async url=>{urls.push(url);return {status:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':asosHtml.replace(/<a href="https:\/\/www.asos.com\/search\/\?page=2&q=hoodie">Load more<\/a>/,''))};},render:async()=>{throw new Error('Nu trebuie pornit browserul.');}};
  const result=await runCustomSearch({...asos,template:'https://www.asos.com/?s=__POFTA_QUERY__'},'hoodie',AbortSignal.timeout(1000),undefined,io);
  assert.equal(result.offers.length,3);assert.equal(result.coverage,'complete');
  assert.deepEqual(urls,['https://www.asos.com/robots.txt','https://www.asos.com/search/?q=hoodie']);
});
test('END: trimite căutarea POST cu query, stoc și deduplicare; parcurge paginile',async()=>{
  const requests=[],updates=[];
  const data=structuredClone(endData);data.results[0].nbPages=2;
  const io={fetch:async(url,_signal,_redirects,options)=>{
    requests.push({url,options});return {status:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':options?JSON.stringify(data):endHtml)};
  },render:async()=>{throw new Error('Nu trebuie pornit browserul.');}};
  const result=await runCustomSearch(end,'hoodie',AbortSignal.timeout(1000),v=>updates.push(v),io);
  const calls=requests.filter(r=>r.options);assert.equal(calls.length,2);
  const body=JSON.parse(calls[0].options.body),params=new URLSearchParams(body.requests[0].params);
  assert.equal(params.get('query'),'hoodie');assert.equal(params.get('distinct'),'true');assert.equal(params.get('filters'),'inventory_available:true');
  assert.equal(body.requests[0].indexName,'shopify_products');
  assert.ok(calls[0].url.startsWith('https://abcdefghij-dsn.algolia.net/'));
  assert.equal(result.offers.length,2);assert.equal(result.coverage,'complete');assert.equal(updates.length,2);
});
test('END: o pagină ulterioară eșuată păstrează ofertele deja primite',async()=>{
  let page=0;
  const io={fetch:async(url,_signal,_redirects,options)=>({status:options&&page++?429:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':options?JSON.stringify(endData):endHtml)}),render:async()=>{throw new Error('Nu este necesar.');}};
  const result=await runCustomSearch(end,'hoodie',AbortSignal.timeout(1000),undefined,io);
  assert.equal(result.offers.length,2);assert.equal(result.coverage,'partial');assert.match(result.note,/429/);
});
