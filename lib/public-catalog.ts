import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import seed from "@/data/catalog.json";
import { liveSiteBundles, type Offer, type Source } from "./catalog-types";
import { buildCatalogIndex } from "./catalog-index";

type Snapshot = { source: Source; updatedAt: string | null; checkedAt?: string; offers: Offer[] };
type Part = { version: string; snapshots: Snapshot[] };
const catalogDir = process.env.CATALOG_SEARCH_DIR ?? join(process.cwd(), ".catalog");
const supported = new Set<Source>(liveSiteBundles.flatMap(bundle => [...bundle.sources]));
const mongo = process.env.MONGODB_URI
  ? new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 1500, timeoutMS: 3000 })
  : null;

let local: Part | undefined;
let remote: Part | undefined;
let published: { version: string; index: ReturnType<typeof buildCatalogIndex> } | undefined;
let refreshing: Promise<void> | undefined;
let loadingLocal: Promise<void> | undefined;
let refreshAfter = 0;

async function readLocal() {
  const entries = await readdir(catalogDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const paths = entries.filter(file => file === "iasi.json" || /^(clothing|search)-[\w-]+\.json$/.test(file)).sort()
    .map(file => join(catalogDir, file));
  const stats = await Promise.all(paths.map(path => stat(path)));
  const version = JSON.stringify(paths.map((path, i) => [path, stats[i].mtimeMs, stats[i].size]));
  if (local?.version === version) return;
  const snapshots = await Promise.all(paths.map(async path => JSON.parse(await readFile(path, "utf8")) as Snapshot | Snapshot[]));
  local = { version, snapshots: snapshots.flat() };
}

async function readRemote() {
  if (!mongo) return;
  const db = mongo.db(process.env.MONGODB_DB || "pofta");
  const collections = ["catalogs", "clothingCatalogs"].map(name => db.collection<Snapshot>(name));
  const metadata = await Promise.all(collections.map(collection => collection.find({}, {
    projection: { _id: 1, updatedAt: 1, checkedAt: 1 }, sort: { _id: 1 },
  }).toArray()));
  const version = JSON.stringify(metadata);
  if (remote?.version === version) return;
  const snapshots = await Promise.all(collections.map(collection => collection.find({}, { projection: { _id: 0 } }).toArray()));
  remote = { version, snapshots: snapshots.flat() };
}

function publish() {
  const version = JSON.stringify([local?.version, remote?.version]);
  if (published?.version === version) return;
  const bySource = new Map<Source, { updatedAt: string | null; offers: Map<string, Offer> }>();
  const snapshots = [...(seed as Snapshot[]), ...(remote?.snapshots ?? []), ...(local?.snapshots ?? [])];
  snapshots.sort((a, b) => (a.checkedAt ?? a.updatedAt ?? "").localeCompare(b.checkedAt ?? b.updatedAt ?? ""));
  for (const snapshot of snapshots) {
    if (!supported.has(snapshot.source) || !Array.isArray(snapshot.offers)) continue;
    // Food and imported store feeds are complete per source. Legacy clothing categories merge by offer ID.
    const accumulated = snapshot.checkedAt !== undefined ? undefined : bySource.get(snapshot.source);
    const offers = accumulated?.offers ?? new Map<string, Offer>();
    for (const offer of snapshot.offers) {
      if (offer.source === snapshot.source && typeof offer.id === "string" && offer.id.length <= 160
        && Number.isSafeInteger(offer.priceBani) && offer.priceBani > 0
        && (offer.currency == null || /^[A-Z]{3}$/.test(offer.currency))) {
        offers.set(offer.id, { ...offer, updatedAt: offer.updatedAt ?? snapshot.updatedAt ?? undefined });
      }
    }
    bySource.set(snapshot.source, { updatedAt: snapshot.updatedAt ?? accumulated?.updatedAt ?? null, offers });
  }
  published = { version, index: buildCatalogIndex([...bySource].map(([source, part]) => ({
    source, updatedAt: part.updatedAt, offers: [...part.offers.values()],
  }))) };
}

export async function getPublicCatalog() {
  if (!refreshing && Date.now() >= refreshAfter) {
    const report = (error: unknown) => console.error("Catalog refresh failed", error);
    loadingLocal = readLocal().then(publish).catch(report);
    refreshing = Promise.all([loadingLocal, readRemote().catch(report)]).then(publish).catch(report).finally(() => {
      refreshAfter = Date.now() + 30_000;
      refreshing = undefined;
      loadingLocal = undefined;
    });
  }
  if (!published) {
    await loadingLocal;
    if (!published) publish();
  }
  return published!.index;
}
