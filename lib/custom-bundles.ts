import { createHash } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { sources, liveSiteBundles, type Source } from './catalog-types';
import { normalizeStoreUrl } from '@/scripts/custom-store.mjs';
import { resolveStoreLogo } from '@/scripts/store-logo.mjs';

const globalDb = globalThis as typeof globalThis & { bundleMongo?: MongoClient };
export function bundleDb() {
  const client = globalDb.bundleMongo ?? new MongoClient(process.env.MONGODB_URI!, { serverSelectionTimeoutMS: 5000 });
  globalDb.bundleMongo = client;
  const db = client.db(process.env.MONGODB_DB || 'pofta');
  return db;
}
export type CustomStore = { id: Source; name: string; url: string; logoUrl?: string; integrated?: boolean; method?: 'http' | 'browser'; template?: string; formSearch?: boolean; status: string; note?: string };
export type CustomBundle = { id: string; name: string; sources: Source[]; stores: CustomStore[] };
export type BundleDocument = { _id: ObjectId; userId: string; name: string; stores: CustomStore[]; createdAt: Date };
export function serializeBundle(doc: BundleDocument): CustomBundle { return { id:`custom-${doc._id}`, name:doc.name, sources:doc.stores.map(store=>store.id), stores:doc.stores }; }
export function makeStore(input: string): CustomStore {
  const url = normalizeStoreUrl(input);
  const host = new URL(url).hostname.replace(/^www\./,'');
  const match = Object.entries(sources).find(([id, source])=>liveSiteBundles.some(bundle=>bundle.sources.some(sourceId=>sourceId===id)) && new URL(source.url).hostname.replace(/^www\./,'')===host);
  if (match) return { id:match[0] as Source, name:match[1].name, url, integrated:true, status:'Colector dedicat disponibil' };
  return { id:`custom-${createHash('sha256').update(host).digest('hex').slice(0,20)}`, name:host, url, status:'Se verifică la prima căutare' };
}
export async function prepareBundleStores(stores: CustomStore[], previous: CustomStore[] = []) {
  return Promise.all(stores.map(async store=>{
    const old=previous.find(value=>value.id===store.id&&value.url===store.url);
    const current=old?{...old,...store,status:old.status}:store;
    if(current.integrated||current.logoUrl)return current;
    const logoUrl=await resolveStoreLogo(current.url);
    return logoUrl?{...current,logoUrl}:current;
  }));
}
let indexes: Promise<unknown> | undefined;
export async function ensureBundleIndexes() {
  indexes ??= Promise.all([
    bundleDb().collection('userBundles').createIndex({userId:1,createdAt:1}),
    bundleDb().collection('bundleSearchLimits').createIndex({expiresAt:1},{expireAfterSeconds:0}),
  ]).catch(error=>{indexes=undefined;throw error;});
  await indexes;
}
export async function ownedBundle(id: string, userId: string) {
  const value=id.replace(/^custom-/, '');
  if (!ObjectId.isValid(value)) return null;
  return bundleDb().collection<BundleDocument>('userBundles').findOne({_id:new ObjectId(value), userId});
}
