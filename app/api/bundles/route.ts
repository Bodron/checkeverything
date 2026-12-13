import { auth } from '@/lib/auth';
import { bundleDb, makeStore, prepareBundleStores, ownedBundle, serializeBundle, ensureBundleIndexes, type BundleDocument } from '@/lib/custom-bundles';
export const runtime='nodejs';
async function user(request: Request) { return (await auth.api.getSession({headers:request.headers}))?.user; }
function sameOrigin(request: Request) { return request.headers.get('origin') === new URL(process.env.BETTER_AUTH_URL || request.url).origin; }
async function bundleInput(request: Request) {
  if(Number(request.headers.get('content-length'))>12000)throw new Error('Cerere prea mare.');
  const raw=await request.text();if(raw.length>12000)throw new Error('Cerere prea mare.');
  const body=JSON.parse(raw);const name=typeof body?.name==='string'?body.name.trim():'';
  if(!name||name.length>60||!Array.isArray(body.urls)||body.urls.length<1||body.urls.length>5||body.urls.some((url:unknown)=>typeof url!=='string'||url.length>1500))throw new Error('Completează numele și între 1 și 5 URL-uri de magazine.');
  const stores=[...new Map(body.urls.map((url:string)=>{const store=makeStore(url);return [store.id,store] as const;})).values()] as ReturnType<typeof makeStore>[];
  return {id:typeof body.id==='string'?body.id:'',name,stores};
}
export async function GET(request: Request) {
  const account=await user(request); if(!account)return Response.json({error:'Conectează-te pentru a vedea bundleurile.'},{status:401});
  await ensureBundleIndexes();
  const docs=await bundleDb().collection<BundleDocument>('userBundles').find({userId:account.id}).sort({createdAt:1}).toArray();
  return Response.json({bundles:docs.map(serializeBundle)},{headers:{'Cache-Control':'private, no-store'}});
}
export async function POST(request: Request) {
  if(!sameOrigin(request))return Response.json({error:'Origine nepermisă.'},{status:403});
  const account=await user(request); if(!account)return Response.json({error:'Conectează-te pentru a salva un bundle.'},{status:401});
  try {
    const input=await bundleInput(request);
    await ensureBundleIndexes();
    const collection=bundleDb().collection<BundleDocument>('userBundles');
    if(await collection.countDocuments({userId:account.id})>=20)return Response.json({error:'Poți salva cel mult 20 de bundleuri.'},{status:400});
    const stores=await prepareBundleStores(input.stores);
    const doc={userId:account.id,name:input.name,stores,createdAt:new Date()}; const saved=await collection.insertOne(doc as BundleDocument);
    return Response.json({bundle:serializeBundle({...doc,_id:saved.insertedId})},{status:201});
  }catch(error){return Response.json({error:error instanceof Error?error.message:'Nu am putut salva bundleul.'},{status:400});}
}
export async function PATCH(request: Request) {
  if(!sameOrigin(request))return Response.json({error:'Origine nepermisă.'},{status:403});
  const account=await user(request);if(!account)return Response.json({error:'Conectează-te pentru a edita un bundle.'},{status:401});
  try{
    const input=await bundleInput(request);
    const existing=await ownedBundle(input.id,account.id);
    if(!existing)return Response.json({error:'Bundleul nu există.'},{status:404});
    const stores=await prepareBundleStores(input.stores,existing.stores);
    const saved=await bundleDb().collection<BundleDocument>('userBundles').findOneAndUpdate({_id:existing._id,userId:account.id},{$set:{name:input.name,stores}},{returnDocument:'after'});
    if(!saved)return Response.json({error:'Bundleul nu mai există.'},{status:404});
    return Response.json({bundle:serializeBundle(saved)},{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return Response.json({error:error instanceof Error?error.message:'Nu am putut modifica bundleul.'},{status:400});}
}
export async function DELETE(request: Request) {
  if(!sameOrigin(request))return Response.json({error:'Origine nepermisă.'},{status:403});
  const account=await user(request); if(!account)return Response.json({error:'Conectează-te.'},{status:401});
  const {ObjectId}=await import('mongodb'); const id=new URL(request.url).searchParams.get('id')?.replace(/^custom-/,'') || '';
  if(!ObjectId.isValid(id))return Response.json({error:'Bundle invalid.'},{status:400});
  const result=await bundleDb().collection('userBundles').deleteOne({_id:new ObjectId(id),userId:account.id});
  return Response.json({deleted:result.deletedCount===1});
}
