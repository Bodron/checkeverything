import {load} from 'cheerio';
import {normalizeStoreUrl,safeStoreFetch} from './custom-store.mjs';

export function storeLogoCandidates(html,base) {
  const $=load(html),candidates=[];
  $('link[href]').each((_,element)=>{
    const link=$(element),rel=(link.attr('rel')||'').toLowerCase().split(/\s+/);
    if(!rel.some(value=>['icon','apple-touch-icon','apple-touch-icon-precomposed'].includes(value)))return;
    try{
      const url=normalizeStoreUrl(new URL(link.attr('href'),base).href);
      const size=Number(link.attr('sizes')?.match(/(\d+)x\d+/)?.[1])||0;
      candidates.push({url,score:(rel.includes('apple-touch-icon')?1000:0)+Math.min(size,256)});
    }catch{}
  });
  candidates.sort((a,b)=>b.score-a.score);
  return [...new Set([...candidates.map(value=>value.url),new URL('/favicon.ico',base).href])].slice(0,4);
}

export async function resolveStoreLogo(url,{fetchImpl=safeStoreFetch,signal=AbortSignal.timeout(6000)}={}) {
  try{
    const page=await fetchImpl(normalizeStoreUrl(url),signal);
    if(page.status!==200)return;
    for(const candidate of storeLogoCandidates(page.body.toString(),page.url)) {
      if(signal.aborted)return;
      try{
        // Validate the image's public DNS and every redirect, too, before saving its URL.
        const image=await fetchImpl(candidate,signal);
        if(image.status===200&&image.body.length>0&&image.body.length<=500_000&&/^image\/(?:png|jpe?g|webp|gif|avif|svg\+xml|(?:x-)?icon|vnd\.microsoft\.icon)(?:;|$)/i.test(image.headers['content-type']||''))return normalizeStoreUrl(image.url);
      }catch{}
    }
  }catch{ /* A missing logo must not prevent saving the bundle. */ }
}
