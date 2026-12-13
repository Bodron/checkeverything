import{test}from'node:test';
import assert from'node:assert/strict';
import{storeLogoCandidates,resolveStoreLogo}from'./store-logo.mjs';

test('descoperă iconițele declarate, inclusiv CDN și căi relative; exclude adrese interne',()=>{
  const html='<link rel="icon" href="/assets/icon.png" sizes="32x32"><link rel="apple-touch-icon" href="//cdn.example.com/brand.png"><link rel="icon" href="http://other.example.com/icon"><link rel="icon" href="https://127.0.0.1/icon"><link rel="icon" href="https://shop.local/logo">';
  assert.deepEqual(storeLogoCandidates(html,'https://shop.example/ro/'),['https://cdn.example.com/brand.png','https://shop.example/assets/icon.png','https://shop.example/favicon.ico']);
});
test('validează și salvează URL-ul imaginii după redirectul public',async()=>{
  const calls=[];
  const fetchImpl=async url=>{calls.push(url);return url==='https://shop.example/'?{status:200,url,body:Buffer.from('<link rel="icon" href="/brand.png">')}:{status:200,url:'https://cdn.example.com/brand.png',body:Buffer.from('PNG'),headers:{'content-type':'image/png'}};};
  assert.equal(await resolveStoreLogo('https://shop.example/',{fetchImpl}),'https://cdn.example.com/brand.png');
  assert.equal(calls.length,2);
});
test('ignoră HTML în locul iconiței, apoi încearcă favicon; erorile nu blochează bundleul',async()=>{
  const fetchImpl=async url=>url.endsWith('favicon.ico')?{status:200,url,body:Buffer.from('ICON'),headers:{'content-type':'image/x-icon'}}:{status:200,url,body:Buffer.from('<link rel="icon" href="/bad.png">'),headers:{'content-type':'text/html'}};
  assert.equal(await resolveStoreLogo('https://shop.example/',{fetchImpl}),'https://shop.example/favicon.ico');
  assert.equal(await resolveStoreLogo('https://shop.example/',{fetchImpl:async()=>{throw new Error('Timeout');}}),undefined);
});
