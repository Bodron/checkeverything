import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { chromium } from 'playwright';
import robotsParser from 'robots-parser';
import { searchSupportedCustomFashion } from './custom-fashion-search.mjs';

const searchFields = [
  'input[type="search"]', 'input[name="q"]', 'input[name="s"]', 'input[name="query"]',
  'input[name="search"]', 'input[name="searchTerm"]', 'input[name="search_query"]',
  'input[name="keyword"]', 'input[placeholder*="caut" i]', 'input[placeholder*="search" i]',
  'input[aria-label*="caut" i]', 'input[aria-label*="search" i]',
].map(selector => `${selector}:not([type="hidden"]):not([disabled]):not([readonly])`).join(',');
const filterField = /categor|filter|filtr/i;

/** @typedef {import('../lib/catalog-types').LiveSourceResult & { method?: 'http' | 'browser', template?: string, formSearch?: boolean }} CustomSearchResult */

export function normalizeStoreUrl(input) {
  const url = new URL(input.includes('://') ? input : `https://${input}`);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('Introdu un URL public HTTPS, fără date de autentificare.');
  const host = url.hostname.toLowerCase();
  if (isIP(host.replace(/[\[\]]/g, '')) || !host.includes('.') || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host)) throw new Error('Adresa trebuie să fie un domeniu public.');
  url.hash = '';
  return url.href;
}
export function isPublicAddress(ip) {
  if (isIP(ip) !== 4) return false;
  const [a,b] = ip.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || b === 2)) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18,19,51].includes(b)) || (a === 203 && b === 0));
}
export async function safeStoreFetch(input, signal, redirects = 0, searchRequest, allowed = () => true) {
  const url = new URL(normalizeStoreUrl(input));
  if (!allowed(url.href)) throw new Error('Site-ul restricționează colectarea acestei pagini prin robots.txt.');
  const records = await lookup(url.hostname, { all: true, family: 4 });
  if (!records.length || records.some(record => !isPublicAddress(record.address))) throw new Error('Domeniul nu indică o adresă publică permisă.');
  signal?.throwIfAborted();
  const response = await new Promise((resolve, reject) => {
    const req = request(url, { signal, timeout: 12000, method:searchRequest?'POST':'GET', headers: { 'User-Agent': 'PoftaProductSearch/1.0', 'Accept-Encoding': 'identity', Accept: 'text/html,application/json,*/*', ...searchRequest?.headers }, lookup: (_host, opts, cb) => opts.all ? cb(null, [{address:records[0].address,family:4}]) : cb(null, records[0].address, 4) }, res => {
      const chunks = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 4_000_000) res.destroy(new Error('Pagina depășește limita de dimensiune.')); else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode || 500, headers: res.headers, body: Buffer.concat(chunks), url: url.href }));
    });
    req.on('timeout', () => req.destroy(new Error('Site-ul răspunde prea lent.'))); req.on('error', reject); req.end(searchRequest?.body);
  });
  if (response.status >= 300 && response.status < 400 && response.headers.location) {
    if (searchRequest) throw new Error('Serviciul de căutare a redirecționat cererea.');
    if (redirects >= 4) throw new Error('Prea multe redirecționări.');
    return safeStoreFetch(new URL(response.headers.location, url).href, signal, redirects + 1, undefined, allowed);
  }
  return response;
}
export function discoverSearch(html, base, includeFallbacks = true) {
  const $ = load(html); const candidates = [];
  $('form').each((_, node) => {
    const form = $(node); if ((form.attr('method') || 'get').toLowerCase() !== 'get') return;
    const input = form.find(searchFields).filter((_, field) => {
      const attrs = $(field);
      return attrs.attr('name') && !filterField.test([attrs.attr('name'), attrs.attr('placeholder'), attrs.attr('aria-label')].join(' '));
    }).first();
    if (!input.attr('name')) return;
    let url;
    try { url = new URL(form.attr('action') || base, base); } catch { return; }
    if (url.origin !== new URL(base).origin || url.username || url.password) return;
    form.find('input[type="hidden"][name]').each((_, hidden) => url.searchParams.set($(hidden).attr('name'), $(hidden).attr('value') || ''));
    url.searchParams.set(input.attr('name'), '__POFTA_QUERY__'); candidates.push(url.href);
  });
  const searchActions = data => {
    if (!data || typeof data !== 'object') return;
    if ([data['@type']].flat().includes('SearchAction')) {
      const target = typeof data.target === 'string' ? data.target : data.target?.urlTemplate;
      const parameter = typeof data['query-input'] === 'string' ? data['query-input'].match(/name=([\w-]+)/)?.[1] : data['query-input']?.valueName;
      if (typeof target === 'string') {
        const placeholder = parameter || 'search_term_string';
        if (target.includes(`{${placeholder}}`)) {
          try {
            const url = new URL(target.replaceAll(`{${placeholder}}`, '__POFTA_QUERY__'), base);
            if (url.origin === new URL(base).origin && !url.username && !url.password) candidates.push(url.href);
          } catch {}
        }
      }
    }
    for (const child of Object.values(data)) if (child && typeof child === 'object') searchActions(child);
  };
  $('script[type="application/ld+json"]').each((_, node) => { try { searchActions(JSON.parse($(node).text())); } catch {} });
  if (includeFallbacks) {
    for (const path of ['/search?q=__POFTA_QUERY__','/?s=__POFTA_QUERY__&post_type=product','/catalogsearch/result/?q=__POFTA_QUERY__']) {
      candidates.push(new URL(path, base).href);
    }
  }
  return [...new Set(candidates)].slice(0, 4);
}
export function parseGenericProducts(html, base, source, name) {
  const $ = load(html), products = new Map();
  const clean = value => String(value || '').replace(/\s+/g,' ').trim();
  const publicLink = value => { if (!value || typeof value !== 'string') return null; try { const u = new URL(value, base); return u.protocol === 'https:' && !u.username && !u.password ? u.href : null; } catch { return null; } };
  const add = (title, href, amount, currency, image) => {
    const url = publicLink(href); const price = Number(amount);
    if (!title || !url || new URL(url).origin !== new URL(base).origin || !Number.isFinite(price) || price <= 0 || !/^[A-Z]{3}$/.test(currency || '')) return;
    products.set(url, { id: createHash('sha256').update(source+url).digest('hex').slice(0,24), source, restaurant:name, name:clean(title), category:'', priceBani:Math.round(price*100), currency, url, image:image ? publicLink(image) : null, updatedAt:new Date().toISOString() });
  };
  const walk = data => {
    if (!data || typeof data !== 'object') return;
    if ([data['@type']].flat().includes('Product')) {
      const offer = Array.isArray(data.offers) ? data.offers[0] : data.offers;
      const image = Array.isArray(data.image) ? data.image[0] : data.image;
      if (offer) add(data.name, data.url || offer.url || data['@id'], offer.price ?? offer.lowPrice, offer.priceCurrency, typeof image === 'string' ? image : image?.url);
    }
    for (const child of Object.values(data)) if (typeof child === 'object') { if (Array.isArray(child)) child.forEach(walk); else walk(child); }
  };
  $('script[type="application/ld+json"]').each((_, node) => { try { walk(JSON.parse($(node).text())); } catch {} });
  $('[itemtype*="schema.org/Product"],.product-item,.product-card,li.product,[data-product-id]').each((_, node) => {
    const card=$(node), link=card.find('a[itemprop="url"],a.product-item-link,a.woocommerce-LoopProduct-link,a[href]').first();
    const title=clean(card.find('[itemprop="name"],.product-item-link,.product-title,h2,h3').first().text() || link.attr('title'));
    const p=card.find('[itemprop="price"]').first(), text=clean(card.find('.price,.product-price').first().text());
    let amount=p.attr('content') || clean(p.text());
    if (!amount) { const m=text.match(/\d[\d\s.,]*/); if (m) { amount=m[0].replace(/\s/g,''); if (/[,\.]\d{2}$/.test(amount)) amount=amount.slice(0,-3).replace(/[.,]/g,'')+'.'+amount.slice(-2); else amount=amount.replace(/[.,]/g,''); } }
    const currency=card.find('[itemprop="priceCurrency"]').attr('content') || (/\b(lei|RON)\b/i.test(text)?'RON':/€|EUR/.test(text)?'EUR':/\$|USD/.test(text)?'USD':/£|GBP/.test(text)?'GBP':/₹|Rs\.|INR/.test(text)?'INR':null);
    const image=card.find('img').first(); add(title,link.attr('href'),amount,currency,image.attr('data-src') || image.attr('src'));
  });
  return [...products.values()];
}
async function renderedHtml(url, signal, query, allowed = () => true) {
  const browser=await chromium.launch({headless:true,args:['--disable-quic']});
  const close=()=>{void browser.close().catch(()=>{});}; signal.addEventListener('abort',close,{once:true});
  try {
    signal.throwIfAborted();
    const context=await browser.newContext({serviceWorkers:'block'});
    await context.addInitScript(() => { Object.defineProperty(globalThis,'RTCPeerConnection',{value:undefined}); Object.defineProperty(globalThis,'webkitRTCPeerConnection',{value:undefined}); });
    await context.routeWebSocket('**/*', socket=>socket.close());
    await context.route('**/*',async route=>{
      if (!allowed(route.request().url()) || route.request().method() !== 'GET' || ['image','font','media'].includes(route.request().resourceType())) return route.abort();
      try { const response=await safeStoreFetch(route.request().url(),signal,0,undefined,allowed); const headers={}; if(response.headers['content-type'])headers['content-type']=response.headers['content-type']; await route.fulfill({status:response.status,headers,body:response.body}); } catch { await route.abort().catch(()=>{}); }
    });
    const page=await context.newPage(); await page.goto(url,{waitUntil:'networkidle',timeout:20000}).catch(()=>{}); signal.throwIfAborted();
    if (query) {
      const fields=page.locator(searchFields);
      let submitted=false;
      for(let i=0;i<Math.min(await fields.count(),8);i++) {
        const field=fields.nth(i);
        if(!await field.isVisible())continue;
        const label = await field.evaluate(input => [input.name, input.placeholder, input.getAttribute('aria-label')].join(' '));
        if(filterField.test(label))continue;
        await field.fill(query,{timeout:3000}); await field.press('Enter',{timeout:3000});
        await page.waitForLoadState('networkidle',{timeout:10000}).catch(()=>{});
        submitted=true; break;
      }
      if(!submitted)throw new Error('Formularul de căutare nu a fost identificat.');
    }
    return {body:await page.content(),url:page.url()};
  } finally { signal.removeEventListener('abort',close); await browser.close(); }
}
/** @returns {Promise<CustomSearchResult>} */
export async function runCustomSearch(store, query, signal, onProgress, io = {fetch:safeStoreFetch, render:renderedHtml}) {
  const robotsUrl = new URL('/robots.txt',store.url).href;
  let robots;
  try { const response=await io.fetch(robotsUrl,signal); if(response.status===200)robots=robotsParser(robotsUrl,response.body.toString()); else if(response.status!==404) throw new Error('robots indisponibil'); } catch { return {source:store.id,offers:[],checkedPages:0,access:'blocked',note:'Nu am putut verifica regulile publice de acces ale site-ului.'}; }
  const allowed=url=>!robots || robots.isAllowed(url,'PoftaProductSearch')!==false;
  if(!allowed(store.url))return {source:store.id,offers:[],checkedPages:0,access:'blocked',note:'Site-ul restricționează colectarea acestei pagini prin robots.txt.'};
  const fetchPage = (url, signal, redirects, searchRequest) => io.fetch(url, signal, redirects, searchRequest, allowed);
  const dedicated=await searchSupportedCustomFashion(store,query,signal,onProgress,{fetch:fetchPage,allowed});
  if(dedicated)return dedicated;
  let checkedPages=0, emptyResult=false, last='Nu am identificat rezultate de produse cu preț. Magazinul necesită o integrare dedicată.';
  const normalize = value => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'');
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  const searchUrl = template => template.replaceAll('__POFTA_QUERY__', encodeURIComponent(query));
  const relevantOffers = response => parseGenericProducts(response.body.toString(),response.url,store.id,store.name)
    .filter(offer => tokens.every(token => normalize(offer.name).includes(token)));

  /** @param {'http' | 'browser'} method @returns {Promise<CustomSearchResult | undefined>} */
  async function tryTemplate(template, method) {
    signal.throwIfAborted();
    try {
      let url=searchUrl(template); const found=new Map(), visited=new Set();
      for (let page=0;page<10 && url && !visited.has(url);page++) {
        if (!allowed(url)) { last="Site-ul restricționează colectarea căutării prin robots.txt."; break; }
        visited.add(url);
        const response=method==='http'?await fetchPage(url,signal):await io.render(url,signal,undefined,allowed); checkedPages++;
        if (response.status && response.status >= 400) { last=`Site-ul a răspuns cu eroarea HTTP ${response.status}.`; break; }
        if (!allowed(response.url)) { last='Site-ul restricționează colectarea paginii de destinație prin robots.txt.'; break; }
        const html=response.body.toString();
        if (/captcha|access denied|verify you are human|cf-chl-/i.test(load(html)('title,h1').text())) { last='Site-ul cere verificare sau restricționează accesul automat.'; break; }
        const offers=relevantOffers(response);
        if (!offers.length) {
          if (/no (?:products|results)(?: were)? found|niciun produs|nu am găsit|0 (?:products|produse|results)/i.test(load(html)('main,[role="main"],.message,.woocommerce-info').text())) emptyResult=true;
          break;
        }
        offers.forEach(offer=>found.set(offer.id,offer));
        if (found.size) onProgress?.({source:store.id,offers:[...found.values()],checkedPages,coverage:'collecting',note:'Se verifică paginile publice identificate automat.'});
        const $=load(html); const next=$('a[rel="next"]').first().attr('href');
        const candidate=next?new URL(next,response.url):null; url=candidate?.origin===new URL(store.url).origin?candidate.href:null;
      }
      if(found.size) return {source:store.id,offers:[...found.values()],checkedPages,coverage:'partial',note:'Paginile publice identificate automat; acoperirea completă nu este confirmată.',method,template};
    } catch(error) { if(signal.aborted)throw error; last='Site-ul nu a putut fi citit prin metoda testată.'; }
  }

  /** @returns {Promise<CustomSearchResult | undefined>} */
  async function tryForm() {
    try {
      const response=await io.render(store.url,signal,query,allowed);
      checkedPages++;
      if(allowed(response.url)) {
        const offers=relevantOffers(response);
        if(offers.length)return {source:store.id,offers,checkedPages,coverage:'partial',method:'browser',formSearch:true,note:'Căutare executată automat în formularul magazinului; acoperirea completă nu este confirmată.'};
      }
    } catch(error) {if(signal.aborted)throw error;}
  }

  if (store.formSearch) {
    const result = await tryForm();
    if (result) return result;
  }
  if (store.template) {
    for (const method of store.method === 'browser' ? ['browser','http'] : ['http','browser']) {
      const result = await tryTemplate(store.template, method);
      if (result) return result;
    }
  }

  let urls = [];
  try {
    const home = await fetchPage(store.url, signal);
    if (home.status < 400 && allowed(home.url)) {
      const html = home.body.toString();
      const declared = discoverSearch(html, home.url, false).map(searchUrl);
      if (declared.length && declared.every(url => !allowed(url))) {
        return {
          source: store.id, offers: [], checkedPages, access: 'blocked', searchUrl: declared[0],
          note: 'Site-ul limitează căutarea automată prin robots.txt. Poți continua căutarea direct în magazin.',
        };
      }
      urls = discoverSearch(html, home.url);
    }
  } catch (error) {
    if (signal.aborted) throw error;
  }
  for (const method of ['http','browser']) {
    for (const template of urls) {
      if (template === store.template) continue;
      const result = await tryTemplate(template, method);
      if (result) return result;
    }
  }
  if (!store.formSearch) {
    const result = await tryForm();
    if (result) return result;
  }
  return {source:store.id,offers:[],checkedPages,access:'unreadable',coverage:'partial',note:emptyResult?'Unele pagini încercate raportează zero produse, dar formularul corect de căutare nu a putut fi confirmat. Magazinul necesită verificarea integrării.':last};
}
