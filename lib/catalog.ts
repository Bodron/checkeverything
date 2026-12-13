import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import seed from "@/data/catalog.json";
import { foodDeliveryIasi, type SearchResult, type SourceCatalog } from "./catalog-types";

const initialCatalog = seed as SourceCatalog[];
const mongo = process.env.MONGODB_URI
  ? new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 3_000 })
  : null;

async function readCatalog(): Promise<SourceCatalog[]> {
  if (mongo) {
    const snapshots = await mongo.db(process.env.MONGODB_DB || "pofta")
      .collection<SourceCatalog>("catalogs").find({}, { projection: { _id: 0 } }).toArray();
    const bySource = new Map(initialCatalog.map((catalog) => [catalog.source, catalog]));
    for (const snapshot of snapshots) bySource.set(snapshot.source, snapshot);
    return [...bySource.values()];
  }

  try {
    const file = await readFile(join(process.cwd(), ".catalog/iasi.json"), "utf8");
    return JSON.parse(file) as SourceCatalog[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return initialCatalog;
  }
}

let catalogCache: { value: SourceCatalog[]; expiresAt: number } | undefined;
let catalogLoad: Promise<SourceCatalog[]> | undefined;

function getCatalog() {
  if (catalogCache && catalogCache.expiresAt > Date.now()) return Promise.resolve(catalogCache.value);
  catalogLoad ??= readCatalog().then((value) => {
    catalogCache = { value, expiresAt: Date.now() + 15_000 };
    return value;
  }).finally(() => {
    catalogLoad = undefined;
  });
  return catalogLoad;
}

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/shawarma|shaworma|shaurma|shaourma|saorma/g, "shaorma");
}

export async function searchOffers(
  query: string,
  source: (typeof foodDeliveryIasi.sources)[number] | "all",
  order: "asc" | "desc",
  limit = 12,
  offset = 0,
): Promise<SearchResult> {
  const tokens = normalize(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  const catalogs = await getCatalog();
  const matchesBySource = new Map(foodDeliveryIasi.sources.map((id) => {
    const catalog = catalogs.find((entry) => entry.source === id);
    const matches = catalog?.offers.filter((offer) => {
      const name = normalize(offer.name);
      const restaurant = normalize(offer.restaurant);
      const category = normalize(offer.category);
      return tokens.every((token) => {
        if (name.includes(token) || restaurant.includes(token)) return true;
        if (token === "burger" && (/snacks/.test(category) || /\b(hot\s*dog|coleslaw|salat[ae]|bites|nuggets?)\b/.test(name))) {
          return false;
        }
        return category.includes(token);
      });
    }).map((offer) => ({ ...offer, updatedAt: offer.updatedAt ?? catalog.updatedAt })) ?? [];
    return [id, matches];
  }));
  const matches = source === "all" ? [...matchesBySource.values()].flat() : matchesBySource.get(source) ?? [];
  const direction = order === "desc" ? -1 : 1;
  matches.sort((a, b) => direction * (a.priceBani - b.priceBani) || a.id.localeCompare(b.id));

  return {
    total: matches.length,
    offers: matches.slice(offset, offset + limit),
    sources: foodDeliveryIasi.sources.map((id) => {
      const catalog = catalogs.find((entry) => entry.source === id);
      return {
        source: id,
        updatedAt: catalog?.updatedAt ?? null,
        checkedAt: catalog?.checkedAt ?? "",
        successfulMenus: catalog?.successfulMenus ?? 0,
        expectedMenus: catalog?.expectedMenus ?? 0,
        matchingOffers: matchesBySource.get(id)?.length ?? 0,
        indexedMenus: new Set(catalog?.offers.map((offer) => offer.url)).size,
      };
    }),
  };
}
