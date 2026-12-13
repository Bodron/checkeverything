import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import type { ClothingSource } from "./clothing-search";
import type { LiveSourceResult, Offer } from "./catalog-types";

type Snapshot = { source: ClothingSource; updatedAt: string; offers: Offer[] };
const mongo = process.env.MONGODB_URI
  ? new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 3_000 })
  : null;

async function loadSnapshots(source: ClothingSource): Promise<Snapshot[]> {
  if (mongo) {
    return mongo.db(process.env.MONGODB_DB || "pofta")
      .collection<Snapshot>("clothingCatalogs").find({ source }, { projection: { _id: 0 } }).toArray();
  }
  const dir = join(process.cwd(), ".catalog");
  try {
    const files = (await readdir(dir)).filter((file) => file.startsWith(`clothing-${source}-`) && file.endsWith(".json"));
    return await Promise.all(files.map(async (file) => JSON.parse(await readFile(join(dir, file), "utf8")) as Snapshot));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function words(value: string) {
  const normalized = value.toLocaleLowerCase("ro").normalize("NFD").replace(/\p{Diacritic}/gu, "");
  return (normalized.match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => {
    if (word === "tricouri") return "tricou";
    if (word === "polos") return "polo";
    if (word === "jeans") return "blugi";
    return word;
  });
}

export async function searchClothingCatalog(source: ClothingSource, query: string): Promise<LiveSourceResult> {
  const tokens = words(query);
  const snapshots = await loadSnapshots(source);
  const offers = new Map<string, Offer>();
  for (const snapshot of snapshots.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    for (const offer of snapshot.offers) {
      const terms = new Set(words(`${offer.name} ${offer.category}`));
      if (tokens.length && tokens.every((token) => terms.has(token))) offers.set(offer.id, offer);
    }
  }
  return {
    source,
    offers: [...offers.values()],
    checkedPages: snapshots.length,
    access: snapshots.length ? undefined : "unreadable",
  };
}
