"use client";
import {useEffect,useState} from 'react';
import {BundleManager} from '@/components/bundle-manager';
import type {CustomBundle} from '@/lib/custom-bundles';
export function AccountBundles() {
  const [bundles,setBundles]=useState<CustomBundle[] | null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void fetch('/api/bundles',{signal:controller.signal,cache:'no-store'}).then(async response=>{
      if(!response.ok)throw new Error('Nu am putut încărca bundleurile.');
      const data=await response.json();setBundles(data.bundles);
    }).catch(()=>{if(!controller.signal.aborted)setError('Nu am putut încărca bundleurile. Reîncarcă pagina.');});
    return ()=>controller.abort();
  },[]);
  return <section className="account-bundles">
    <h2>Bundleurile mele</h2>
    {error && <p role="alert">{error}</p>}
    {!error && bundles === null && <p role="status">Se încarcă bundle-urile…</p>}
    {bundles && <BundleManager bundles={bundles} onChange={setBundles} />}
  </section>;
}
