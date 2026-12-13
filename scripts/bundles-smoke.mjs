import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import nextEnv from '@next/env';
import {MongoClient} from 'mongodb';
nextEnv.loadEnvConfig(process.cwd());
const base=process.env.BETTER_AUTH_URL || 'http://localhost:3000';
assert.ok(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const mongo=new MongoClient(process.env.MONGODB_URI),db=mongo.db(process.env.MONGODB_DB||'pofta');
const emails=[0,1].map(()=>`bundles-smoke-${randomBytes(8).toString('hex')}@example.invalid`);
const cookies=[];
async function call(path,method='GET',body,cookie=cookies[0],origin=base){return fetch(new URL(path,base),{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method!=='GET'?{Origin:origin,'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}
try {
  assert.equal((await call('/api/bundles','GET',undefined,'')).status,401);
  for(const email of emails){const response=await call('/api/auth/sign-up/email','POST',{name:'Bundle test',email,password:randomBytes(24).toString('base64url')},'');assert.equal(response.status,200);cookies.push(response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; '));}
  assert.equal((await call('/api/bundles','POST',{name:'Bad',urls:['https://127.0.0.1']})).status,400);
  assert.equal((await call('/api/bundles','POST',{name:'Bad',urls:['https://www.emag.ro']},cookies[0],'https://untrusted.invalid')).status,403);
  const response=await call('/api/bundles','POST',{name:'Magazine de test',urls:['https://www.zara.com/ro/ro/','https://www.emag.ro','https://shop.example.com']});assert.equal(response.status,201);
  const {bundle}=await response.json();assert.equal(bundle.stores.length,3);assert.equal(bundle.stores[0].id,'zara');assert.ok(bundle.stores[2].id.startsWith('custom-'));
  const list=await (await call('/api/bundles')).json();assert.ok(list.bundles.some(value=>value.id===bundle.id));
  const other=await (await call('/api/bundles','GET',undefined,cookies[1])).json();assert.equal(other.bundles.length,0);
  const edit={id:bundle.id,name:'Magazine editate',urls:['https://www.zara.com/ro/ro/','https://www.emag.ro','https://www2.hm.com/ro_ro/']};
  assert.equal((await call('/api/bundles','PATCH',edit,'')).status,401);
  assert.equal((await call('/api/bundles','PATCH',edit,cookies[0],'https://untrusted.invalid')).status,403);
  assert.equal((await call('/api/bundles','PATCH',edit,cookies[1])).status,404);
  assert.equal((await call('/api/bundles','PATCH',{...edit,urls:['https://127.0.0.1']})).status,400);
  assert.equal((await call('/api/bundles','PATCH',{...edit,urls:Array(6).fill('https://www.emag.ro')})).status,400);
  const updated=await call('/api/bundles','PATCH',edit);assert.equal(updated.status,200);
  const changed=(await updated.json()).bundle;assert.equal(changed.id,bundle.id);assert.equal(changed.name,edit.name);assert.equal(changed.stores.length,3);assert.equal(changed.stores[2].id,'hm');
  const reloaded=(await (await call('/api/bundles')).json()).bundles;assert.equal(reloaded.length,1);assert.equal(reloaded[0].name,edit.name);assert.equal(reloaded[0].stores[2].id,'hm');
  const added=await call('/api/bundles','PATCH',{...edit,urls:[...edit.urls,'https://www.altex.ro/']});assert.equal(added.status,200);assert.equal((await added.json()).bundle.stores.length,4);
  const foreign=await call(`/api/live-search?bundle=${bundle.id}&source=zara&q=rucsac`,'GET',undefined,cookies[1]);assert.equal(foreign.status,404);
  const deletedOther=await (await call(`/api/bundles?id=${bundle.id}`,'DELETE',undefined,cookies[1])).json();assert.equal(deletedOther.deleted,false);
  assert.equal((await call(`/api/live-search?bundle=${bundle.id}&source=custom-evil&q=x`)).status,400);
  const deleted=await (await call(`/api/bundles?id=${bundle.id}`,'DELETE')).json();assert.equal(deleted.deleted,true);
  console.log('PASS creare, editare fără duplicare, redenumire, adăugare și eliminare site, reîncărcare, autentificare, izolare între conturi, CSRF, validare URL, limită magazine, ștergere');
} finally {
  for(const email of emails){const user=await db.collection('authUsers').findOne({email});if(!user)continue;const ids=[user._id,user._id.toString()];await db.collection('userBundles').deleteMany({userId:{$in:ids}});await db.collection('bundleSearchLimits').deleteMany({_id:{$regex:`^${user._id}:`}});await db.collection('authSessions').deleteMany({userId:{$in:ids}});await db.collection('authAccounts').deleteMany({userId:{$in:ids}});await db.collection('authUsers').deleteOne({_id:user._id});}
  await mongo.close();console.log('CLEANUP conturile și bundleurile temporare au fost eliminate');
}
