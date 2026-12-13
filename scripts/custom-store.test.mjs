import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeStoreUrl,isPublicAddress,discoverSearch,parseGenericProducts,safeStoreFetch} from './custom-store.mjs';
test('respinge URL-uri interne, IP-uri și credențiale',async()=>{
  for(const url of ['http://example.com','https://127.0.0.1','https://[::1]','https://localhost','https://shop.local','https://user:pass@example.com','https://example.com:8443'])assert.throws(()=>normalizeStoreUrl(url));
  for(const ip of ['127.0.0.1','10.2.3.4','192.168.1.1','172.16.0.1','169.254.169.254','100.100.100.200','::1','::ffff:127.0.0.1'])assert.equal(isPublicAddress(ip),false);
  assert.equal(isPublicAddress('8.8.8.8'),true);
  await assert.rejects(safeStoreFetch('https://127.0.0.1',AbortSignal.timeout(100)));
});
test('identifică formularul GET și păstrează parametrii de căutare',()=>{
  const urls=discoverSearch('<form action="/find"><input type="hidden" name="type" value="product"><input type="search" name="term"></form>','https://shop.example/ro/');
  assert.equal(urls[0],'https://shop.example/find?type=product&term=__POFTA_QUERY__');
  assert.ok(!discoverSearch('<form method="POST" action="https://other.example/"><input name="q"></form>','https://shop.example/')[0].includes('other.example'));
});
test('citește produse JSON-LD, monede, imagini; exclude prețuri lipsă și alte magazine',()=>{
  const product={'@type':'Product',name:'Rucsac urban',url:'/rucsac',image:'/photo.jpg',offers:{price:'123.45',priceCurrency:'EUR'}};
  const html=`<script type="application/ld+json">${JSON.stringify({'@graph':[product,{...product,url:'https://other.example/product'},{...product,url:'/no-price',offers:{}}]})}</script>`;
  const offers=parseGenericProducts(html,'https://shop.example/search?q=rucsac','custom-shop','Magazin');
  assert.equal(offers.length,1);assert.equal(offers[0].priceBani,12345);assert.equal(offers[0].currency,'EUR');assert.equal(offers[0].image,'https://shop.example/photo.jpg');
});
test('citește carduri WooCommerce fără a inventa preț sau monedă',()=>{
  const html='<li class="product"><a class="woocommerce-LoopProduct-link" href="/p"><h2>Rucsac</h2><img src="/p.jpg"><span class="price">1.299,90 lei</span></a></li><li class="product"><a href="/missing"><h2>Fără preț</h2></a></li>';
  const offers=parseGenericProducts(html,'https://shop.example/search','custom-shop','Shop');assert.equal(offers.length,1);assert.equal(offers[0].priceBani,129990);assert.equal(offers[0].currency,'RON');
});

test('căutarea trece automat la browser, parcurge paginile și exclude produse nepotrivite',async()=>{
  const {runCustomSearch}=await import('./custom-store.mjs');
  const calls=[],updates=[];
  const store={id:'custom-fixture',name:'Fixture',url:'https://shop.example/'};
  const product=(name,url,price)=>({'@type':'Product',name,url,offers:{price,priceCurrency:'RON'}});
  const html=(items,next='')=>`<script type="application/ld+json">${JSON.stringify(items)}</script>${next?`<a rel="next" href="${next}">Următoarea</a>`:''}`;
  const io={
    fetch:async url=>({status:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':url===store.url?'<form action="/find"><input type="search" name="q"></form>':'<main>Se încarcă prin JavaScript</main>')}),
    render:async url=>{calls.push(url);return {url,body:html(url.includes('page=2')?[product('Rucsac mare','/p2',150),product('Scaun','/wrong',40)]:[product('Rucsac mic','/p1',100)],url.includes('page=2')?'':'/find?q=rucsac&page=2')};},
  };
  const result=await runCustomSearch(store,'rucsac',AbortSignal.timeout(1000),value=>updates.push(value),io);
  assert.equal(result.method,'browser');assert.equal(result.template,'https://shop.example/find?q=__POFTA_QUERY__');
  assert.deepEqual(result.offers.map(offer=>offer.name),['Rucsac mic','Rucsac mare']);assert.equal(result.coverage,'partial');assert.equal(calls.length,2);assert.equal(updates.at(-1).offers.length,2);
});
test('metoda salvată este reutilizată fără redescoperirea formularului',async()=>{
  const {runCustomSearch}=await import('./custom-store.mjs');
  const calls=[];
  const store={id:'custom-fixture',name:'Fixture',url:'https://shop.example/',method:'http',template:'https://shop.example/find?q=__POFTA_QUERY__'};
  const io={fetch:async url=>{calls.push(url);return {status:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':JSON.stringify(''))};},render:async()=>{throw new Error('Browserul nu trebuie folosit pentru rezultatele valide HTTP.');}};
  io.fetch=async url=>{calls.push(url);return {status:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':'<script type="application/ld+json">{"@type":"Product","name":"Tricou polo","url":"/p","offers":{"price":99,"priceCurrency":"RON"}}</script>')};};
  const result=await runCustomSearch(store,'tricou polo',AbortSignal.timeout(1000),undefined,io);
  assert.equal(result.offers.length,1);assert.equal(result.method,'http');assert.ok(calls.includes('https://shop.example/find?q=tricou%20polo'));assert.ok(!calls.includes(store.url));
});

test('descoperă SearchAction relativ cu parametru propriu și ignoră formulare defecte',()=>{
  const action={'@type':'WebSite',potentialAction:{'@type':'SearchAction',target:{'@type':'EntryPoint',urlTemplate:'/ro/cauta?term={keyword}'},'query-input':'required name=keyword'}};
  const html=`<form action="https://["><input name="q"></form><script type="application/ld+json">${JSON.stringify(action)}</script>`;
  assert.equal(discoverSearch(html,'https://shop.example/')[0],'https://shop.example/ro/cauta?term=__POFTA_QUERY__');
  assert.equal(discoverSearch('<form action="/cauta"><input name="search_query"></form>','https://shop.example/')[0],'https://shop.example/cauta?search_query=__POFTA_QUERY__');
});

test('o pagină fără rezultate nu oprește încercarea formularului corect',async()=>{
  const {runCustomSearch}=await import('./custom-store.mjs');
  const product='<script type="application/ld+json">{"@type":"Product","name":"Hoodie cotton","url":"/hoodie","offers":{"price":129,"priceCurrency":"RON"}}</script>';
  const store={id:'custom-fixture',name:'Fixture',url:'https://shop.example/'};
  const io={fetch:async url=>({status:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':url===store.url?'<form action="/wrong"><input name="q"></form><form action="/correct"><input name="q"></form>':url.includes('/correct')?product:'<main>No products found</main>')}),render:async url=>({url,body:'<main>No products found</main>'})};
  const result=await runCustomSearch(store,'hoodie',AbortSignal.timeout(1000),undefined,io);
  assert.equal(result.offers.length,1);
  assert.equal(result.template,'https://shop.example/correct?q=__POFTA_QUERY__');
});

test('pagina următoare goală păstrează produsele deja găsite',async()=>{
  const {runCustomSearch}=await import('./custom-store.mjs');
  const store={id:'custom-fixture',name:'Fixture',url:'https://shop.example/',method:'http',template:'https://shop.example/find?q=__POFTA_QUERY__'};
  const io={fetch:async url=>({status:200,url,body:Buffer.from(url.endsWith('/robots.txt')?'':url.includes('page=2')?'<main>No products found</main>':'<script type="application/ld+json">{"@type":"Product","name":"Hoodie","url":"/hoodie","offers":{"price":129,"priceCurrency":"RON"}}</script><a rel="next" href="/find?q=hoodie&page=2">Next</a>')}),render:async()=>{throw new Error('Nu este necesar browserul.');}};
  const result=await runCustomSearch(store,'hoodie',AbortSignal.timeout(1000),undefined,io);
  assert.equal(result.offers.length,1);
  assert.equal(result.checkedPages,2);
});

test('un șablon salvat expirat permite redescoperirea formularului', async () => {
  const { runCustomSearch } = await import('./custom-store.mjs');
  const store = { id: 'custom-fixture', name: 'Fixture', url: 'https://shop.example/', method: 'http', template: 'https://shop.example/old?q=__POFTA_QUERY__' };
  const product = '<script type="application/ld+json">{"@type":"Product","name":"Pantofi Samba","url":"/samba","offers":{"price":499,"priceCurrency":"RON"}}</script>';
  const io = {
    async fetch(url) {
      if (url === store.url) return { url, status: 200, body: Buffer.from('<form action="/new"><input type="search" name="q"></form>') };
      return { url, status: url.includes('/old') ? 404 : 200, body: Buffer.from(url.includes('/new') ? product : '') };
    },
    async render(url) { return { url, status: 404, body: '' }; },
  };
  const result = await runCustomSearch(store, 'samba', AbortSignal.timeout(1000), undefined, io);
  assert.equal(result.template, 'https://shop.example/new?q=__POFTA_QUERY__');
  assert.equal(result.offers[0].name, 'Pantofi Samba');
});

test('un formular blocat prin robots.txt produce un link manual fără cereri spre rezultate', async () => {
  const { runCustomSearch } = await import('./custom-store.mjs');
  const store = { id: 'custom-fixture', name: 'Fixture', url: 'https://shop.example/' };
  const requested = [];
  const io = {
    async fetch(url) {
      requested.push(url);
      const body = url.endsWith('/robots.txt')
        ? 'User-agent: *\nDisallow: /*search?*\n'
        : '<form action="/search"><input type="hidden" name="q" value="default"><input type="search" name="q"><input type="hidden" name="lang" value="ro_RO"></form>';
      return { url, status: 200, body: Buffer.from(body) };
    },
    async render(url) { requested.push(url); return { url, body: '' }; },
  };
  const result = await runCustomSearch(store, 'pantofi samba', AbortSignal.timeout(1000), undefined, io);
  assert.equal(result.access, 'blocked');
  assert.equal(result.searchUrl, 'https://shop.example/search?q=pantofi%20samba&lang=ro_RO');
  assert.deepEqual(requested, ['https://shop.example/robots.txt', store.url]);
});
