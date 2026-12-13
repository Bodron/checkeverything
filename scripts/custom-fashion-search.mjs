import {createHash} from 'node:crypto';
import {load} from 'cheerio';

const supportedHosts = new Set(['asos.com','endclothing.com']);
const host = url => new URL(url).hostname.replace(/^www\./,'');
const clean = value => String(value || '').replace(/\s+/g,' ').trim();
function offer(store, name, url, price, currency, image) {
  if(!name || !Number.isFinite(price) || price<=0 || !['GBP','EUR','USD','RON'].includes(currency))return null;
  return {id:createHash('sha256').update(store.id+url).digest('hex').slice(0,24),source:store.id,restaurant:store.name,name:clean(name),category:'',priceBani:Math.round(price*100),currency,url,image,updatedAt:new Date().toISOString()};
}
function imageUrl(value,base) {
  if(typeof value!=='string'||!value)return null;
  try {const url=new URL(value,base);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}catch{return null;}
}
function asosImages($) {
  const images=new Map();
  $('script').each((_,element)=>{
    const match=$(element).text().match(/window\.asos\.plp\._data\s*=\s*JSON\.parse\('((?:\\[\s\S]|[^'\\])*)'\)/);
    if(!match)return;
    try {
      // Decode a quoted JSON string, never evaluate the storefront's JavaScript.
      const encoded='"'+match[1].replace(/\\[\s\S]|"/g,token=>token==="\\'"?"'":token==='"'?'\\"':token)+'"';
      const data=JSON.parse(JSON.parse(encoded));
      for(const product of data.search?.products ?? []) {
        if(typeof product.image!=='string')continue;
        const url=imageUrl(product.image.startsWith('images.asos-media.com/')?`https://${product.image}`:product.image,'https://www.asos.com/');
        if(url&&new URL(url).hostname==='images.asos-media.com') {
          const image=new URL(url);image.searchParams.set('wid','640');image.searchParams.set('fit','constrain');
          images.set(String(product.id),image.href);
        }
      }
    }catch{ /* Keep the directly available card images if the state format changes. */ }
  });
  return images;
}
export function parseAsosProducts(html,base,store) {
  const $=load(html), offers=new Map(), images=asosImages($);
  $('li[id^="product-"]').each((_,element)=>{
    const card=$(element), link=card.find('a[href*="/prd/"]').first();
    let url;try{url=new URL(link.attr('href'),base);}catch{return;}
    if(host(url)!=='asos.com'||url.protocol!=='https:'||url.username||url.password)return;
    url.hash='';
    const name=card.find('[class*="productDescription_"]').first().text();
    // The accessible label distinguishes the current selling price from the crossed-out original.
    const label=card.find('[aria-label]').map((_,node)=>$(node).attr('aria-label')).get().find(value=>/\bprice\b/i.test(value)) || '';
    const match=label.match(/current price\s*(?:from\s*)?(£|€|\$|GBP|EUR|USD|RON)\s*([\d,]+(?:\.\d{1,2})?)/i)
      ||label.match(/^Price\s*(?:from\s*)?(£|€|\$|GBP|EUR|USD|RON)\s*([\d,]+(?:\.\d{1,2})?)/i);
    if(!match)return;
    const currency=({'£':'GBP','€':'EUR','$':'USD'})[match[1]]||match[1].toUpperCase();
    const image=card.find('img').first();
    const photo=imageUrl(image.attr('src')||image.attr('data-src'),base)||images.get(card.attr('id')?.replace(/^product-/,''))||null;
    const value=offer(store,name,url.href,Number(match[2].replaceAll(',','')),currency,photo);
    if(value)offers.set(url.href,value);
  });
  const next=$('a[rel="next"]').first().attr('href') || $('a').filter((_,node)=>/^load more$/i.test(clean($(node).text()))).first().attr('href');
  return {offers:[...offers.values()],next:next?new URL(next,base).href:null};
}
export function endSearchConfig(html) {
  // Parse only the storefront's JSON configuration; never execute its scripts.
  const raw=html.match(/window\.algoliaShopify\.config = (\{[^\n]+\});/);
  if(!raw)throw new Error('Configurația publică END nu a fost identificată.');
  const config=JSON.parse(raw[1]);
  if(!/^[A-Z0-9]{10}$/.test(config.app_id)||typeof config.search_api_key!=='string'||!config.search_api_key||!/^\w{1,40}$/.test(config.index_prefix))throw new Error('Configurația publică de căutare END s-a schimbat.');
  const currency=config.store_currency;
  if(!['GBP','EUR','USD','RON'].includes(currency))throw new Error('Moneda END nu a putut fi confirmată.');
  return {appId:config.app_id,key:config.search_api_key,index:`${config.index_prefix}products`,currency};
}
export function parseEndProducts(data,store,currency) {
  const result=data.results?.[0];
  if(!result||!Array.isArray(result.hits)||result.error)throw new Error('Răspunsul căutării END nu este valid.');
  const offers=new Map();
  for(const hit of result.hits) {
    if(hit.inventory_available!==true||typeof hit.handle!=='string'||!/^[a-z0-9-]+$/.test(hit.handle))continue;
    // END's base `price` can be zero: the visible price is in the market-specific field.
    const price=hit[`market_pricing_${currency.toLowerCase()}`]?.price;
    if(typeof price!=='number')continue;
    const url=new URL(`/products/${hit.handle}`,store.url).href;
    const value=offer(store,hit.title,url,price,currency,imageUrl(hit.product_image||hit.image,store.url));
    if(value)offers.set(url,value);
  }
  return {offers:[...offers.values()],pages:result.nbPages,total:result.nbHits};
}

/** @returns {Promise<(import('../lib/catalog-types').LiveSourceResult & {method?: 'http' | 'browser', template?: string, formSearch?: boolean}) | null>} */
export async function searchSupportedCustomFashion(store,query,signal,onProgress,{fetch:fetchPage,allowed}) {
  const domain=host(store.url);if(!supportedHosts.has(domain))return null;
  const all=new Map();let checkedPages=0,complete=false;
  const result=()=>({source:store.id,offers:[...all.values()],checkedPages,coverage:complete?'complete':'partial',note:complete?'Căutarea publică a magazinului a fost parcursă.':'Rezultate din căutarea publică a magazinului; colectarea este parțială.'});
  const publish=offers=>{offers.forEach(value=>all.set(value.url,value));onProgress?.({...result(),coverage:'collecting'});};
  const searchUrl=new URL(domain==='asos.com'?'/search/':'/search',store.url);searchUrl.searchParams.set('q',query);
  if(!allowed(searchUrl.href))return {...result(),access:'blocked',note:'Site-ul restricționează accesul la căutare prin robots.txt.'};
  try {
    if(domain==='asos.com') {
      let url=searchUrl.href;
      const visited=new Set();
      for(let page=0;page<10&&url&&!visited.has(url);page++) {
        signal.throwIfAborted();if(!allowed(url))break;visited.add(url);
        const response=await fetchPage(url,signal);checkedPages++;
        const destination=new URL(response.url);
        if(response.status!==200||destination.origin!==searchUrl.origin||destination.pathname!==searchUrl.pathname||destination.searchParams.get('q')!==query||!allowed(response.url))throw new Error(`ASOS nu a returnat pagina de rezultate (HTTP ${response.status}).`);
        const batch=parseAsosProducts(response.body.toString(),response.url,store);
        if(!batch.offers.length) {
          const text=load(response.body.toString())('main').text();
          complete=/no results|nothing matched|0 styles found/i.test(text);break;
        }
        publish(batch.offers);
        const next=batch.next?new URL(batch.next):null;
        url=next?.origin===searchUrl.origin&&next.pathname===searchUrl.pathname&&next.searchParams.get('q')===query?next.href:null;
        if(!url)complete=true;
      }
    }else{
      const response=await fetchPage(searchUrl.href,signal);checkedPages++;
      if(response.status!==200||host(response.url)!==domain||!allowed(response.url))throw new Error(`END nu a returnat căutarea (HTTP ${response.status}).`);
      const config=endSearchConfig(response.body.toString());
      // This is the read-only Algolia search operation used by END's public storefront.
      const endpoint=`https://${config.appId.toLowerCase()}-dsn.algolia.net/1/indexes/*/queries`;
      for(let page=0;page<10;page++) {
        signal.throwIfAborted();
        const params=new URLSearchParams({query,page:String(page),hitsPerPage:'36',distinct:'true',filters:'inventory_available:true'});
        const response=await fetchPage(endpoint,signal,0,{headers:{'Content-Type':'application/json','x-algolia-application-id':config.appId,'x-algolia-api-key':config.key},body:JSON.stringify({requests:[{indexName:config.index,params:params.toString()}]})});checkedPages++;
        if(response.status!==200)throw new Error(`END: serviciul de căutare a răspuns HTTP ${response.status}.`);
        const batch=parseEndProducts(JSON.parse(response.body.toString()),store,config.currency);publish(batch.offers);
        if(Number.isInteger(batch.pages)&&page+1>=batch.pages){complete=true;break;}
        if(!batch.offers.length)break;
      }
    }
    return all.size||complete?result():{...result(),access:'unreadable',note:'Structura rezultatelor magazinului nu a putut fi confirmată.'};
  }catch(error){if(signal.aborted)throw error;return {...result(),...(all.size?{}:{access:'unreadable'}),note:error instanceof Error?error.message:'Nu am putut citi căutarea magazinului.'};}
}
