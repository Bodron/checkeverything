import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { liveSiteBundles } from "../lib/catalog-types.ts";

const file = process.argv[2];
if (!file) throw new Error("Utilizare: node scripts/import-search-catalog.mjs fisier.json");
const input = JSON.parse(await readFile(file, "utf8"));
const source = liveSiteBundles.flatMap(bundle => bundle.sources).find(id => id === input?.source);
if (!source || !Array.isArray(input.offers) || !Number.isFinite(Date.parse(input.updatedAt))) {
  throw new Error("Fișierul trebuie să conțină o sursă din aplicație, updatedAt și o listă de oferte.");
}

function https(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

const optionalFields = ["location", "seller", "condition", "availability", "ean", "mpn", "brand"];
const ids = new Set();
const offers = input.offers.map((offer, index) => {
  const valid = offer && typeof offer.id === "string" && offer.id.length > 0 && offer.id.length <= 160
    && !ids.has(offer.id) && typeof offer.name === "string" && offer.name.trim()
    && Number.isSafeInteger(offer.priceBani) && offer.priceBani > 0 && https(offer.url)
    && (offer.currency == null || /^[A-Z]{3}$/.test(offer.currency));
  if (!valid) throw new Error("Oferta " + (index + 1) + " are date invalide sau un ID duplicat.");
  ids.add(offer.id);
  return {
    id: offer.id, source, name: offer.name, restaurant: typeof offer.restaurant === "string" ? offer.restaurant : source,
    category: typeof offer.category === "string" ? offer.category : "", priceBani: offer.priceBani,
    currency: offer.currency ?? "RON", url: offer.url, image: https(offer.image) ? offer.image : null,
    ...(typeof offer.updatedAt === "string" && Number.isFinite(Date.parse(offer.updatedAt)) ? { updatedAt: offer.updatedAt } : {}),
    ...Object.fromEntries(optionalFields.filter(key => typeof offer[key] === "string").map(key => [key, offer[key]])),
  };
});

const dir = process.env.CATALOG_SEARCH_DIR ?? join(process.cwd(), ".catalog");
const target = join(dir, "search-" + source + ".json");
const temporary = target + "." + randomUUID() + ".tmp";
const updatedAt = new Date(input.updatedAt).toISOString();
await mkdir(dir, { recursive: true });
try {
  await writeFile(temporary, JSON.stringify({ source, updatedAt, checkedAt: updatedAt, offers }), { flag: "wx" });
  await rename(temporary, target);
} finally {
  await rm(temporary, { force: true });
}
console.log(source + " — " + offers.length + " oferte publicate în " + target);
