"use client";
import Image from 'next/image';
import {useState} from 'react';
import {Globe2} from 'lucide-react';
import assets from '@/public/store-logos/sources.json';
import type {Source} from '@/lib/catalog-types';

export function SourceLogo({source,name,url,logoUrl}:{source:Source;name:string;url?:string;logoUrl?:string}) {
  const [failed,setFailed]=useState<string[]>([]);
  const asset=assets[source as keyof typeof assets];
  let origin: string | undefined;
  try {
    const parsed = new URL(url ?? '');
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) origin = parsed.origin;
  } catch {}
  let declaredLogo: string | undefined;
  try { const logo=new URL(logoUrl ?? '');if(logo.protocol==='https:'&&!logo.username&&!logo.password)declaredLogo=logo.href; } catch {}
  const candidates = asset ? [`/store-logos/${asset.file}`] : origin ? [
    ...(declaredLogo ? [declaredLogo] : []),
    `${origin}/favicon.ico`,
    `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(origin)}&sz=64`,
  ] : [];
  const src = candidates.find(candidate => !failed.includes(candidate));
  return <span className={`bundle-store-logo${source === "pcgarage" ? " bundle-store-logo--pcgarage" : source === "flanco" ? " bundle-store-logo--flanco" : ""}`} title={name}>
    {src ? <Image src={src} alt={name} width={28} height={28} unoptimized draggable={false} referrerPolicy="no-referrer" onError={()=>setFailed(previous=>[...previous,src])} /> : <Globe2 size={18} role="img" aria-label={name} />}
  </span>;
}
