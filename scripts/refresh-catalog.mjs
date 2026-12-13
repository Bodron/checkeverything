import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { loadEnvFile } from "node:process";
import { CheerioCrawler } from "@crawlee/cheerio";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler } from "@crawlee/playwright";
import { MongoClient } from "mongodb";
import { skipUnusedBrowserAssets } from "./browser-navigation.mjs";
import { directories, discoverMenuUrls } from "./menu-directories.mjs";
import { parseGlovo, parseIasi, parseWolt, parseWoltProductGrid, woltSections } from "./menu-parsers.mjs";

for (const filename of [".env.local", ".env"]) {
  try {
    loadEnvFile(filename);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

const knownMenus = [
  ["wolt", "Smash Baby", "https://wolt.com/ro/rou/iasi/restaurant/smash-baby-67db0569e014794baf5908ea"],
  ["wolt", "La Grilloteca", "https://wolt.com/ro/rou/iasi/restaurant/la-grilloteca-6afb0ad73d9d51f660313b7a"],
  ["wolt", "Bucătăria SPIC", "https://wolt.com/ro/rou/iasi/restaurant/bucataria-spic-68203a3a229d2ca1922257aa"],
  ["wolt", "Tiki Bistro", "https://wolt.com/ro/rou/iasi/restaurant/tiki-bistro-delivery-67dd620bed4206791c6498c8"],
  ["glovo", "Smash Baby", "https://glovoapp.com/ro/ro/iasi/stores/smash-baby-burger-ias"],
  ["glovo", "Smash by Vivo", "https://glovoapp.com/ro/ro/iasi/stores/smash-by-vivo-ias"],
  ["glovo", "FRYDAY", "https://glovoapp.com/ro/ro/iasi/stores/fryday-iasi"],
  ["glovo", "Tiki Bistro", "https://glovoapp.com/ro/ro/iasi/stores/tiki-bistro-ias"],
  ["iasi", "Tiki Bistro", "https://iasi-delivery.ro/restaurants/tiki-bistro"],
].map(([source, restaurant, url]) => ({ source, restaurant, url }));

const requested = process.argv[2];
if (requested && !Object.hasOwn(directories, requested)) {
  throw new Error("Sursă necunoscută. Opțiuni: wolt, glovo, iasi.");
}

const activeSources = requested ? [requested] : Object.keys(directories);
const configuredLimit = Number(process.env.SCRAPE_MAX_MENUS ?? 32);
if (!Number.isInteger(configuredLimit) || configuredLimit < 4 || configuredLimit > 100) {
  throw new Error("SCRAPE_MAX_MENUS trebuie să fie între 4 și 100.");
}
const parsed = new Map();
const configuration = () => new Configuration({ persistStorage: false });
const options = {
  maxConcurrency: 2,
  maxRequestRetries: 0,
  respectRobotsTxtFile: true,
  retryOnBlocked: false,
  failedRequestHandler({ request }, error) {
    console.error(`${request.userData.restaurant || request.userData.source}: ${error.message}`);
  },
};

const discovered = new Map();
const directoryCrawler = new CheerioCrawler({
  ...options,
  navigationTimeoutSecs: 15,
  requestHandler({ request, $ }) {
    const { source } = request.userData;
    const urls = discoverMenuUrls($, source);
    if (!urls.length) throw new Error("Directorul public nu a returnat linkuri către meniuri.");
    discovered.set(source, urls);
  },
}, configuration());
await directoryCrawler.run(activeSources.map((source) => ({
  url: directories[source].url,
  userData: { source },
})));

const active = activeSources.flatMap((source) => {
  const group = knownMenus.filter((menu) => menu.source === source);
  const byUrl = new Map(group.map((menu) => [menu.url, menu]));
  const selected = [...new Set([...byUrl.keys(), ...(discovered.get(source) ?? [])])].slice(0, configuredLimit);
  console.log(`${source}: ${discovered.get(source)?.length ?? 0} meniuri găsite în director, ${selected.length} programate.`);
  return selected.map((url) => byUrl.get(url) ?? { source, url });
});

function saveMenu(menu, offers) {
  if (!offers.length) throw new Error("Meniul public nu conține prețuri citibile.");
  parsed.set(menu.url, offers);
}

const htmlMenus = active.filter((menu) => menu.source !== "iasi");
const browserMenus = active.filter((menu) => menu.source === "iasi");

const runs = [];
const woltCategoryMenus = new Map();
if (htmlMenus.length) {
  const crawler = new CheerioCrawler({
    ...options,
    navigationTimeoutSecs: 15,
    async requestHandler({ request, $ }) {
      const menu = request.userData;
      if (menu.category) {
        const offers = parseWoltProductGrid($, menu, menu.category);
        if (!offers.length) throw new Error("Categoria publică nu conține prețuri citibile.");
        const aggregate = woltCategoryMenus.get(menu.url);
        for (const offer of offers) aggregate.offers.set(offer.id, offer);
        aggregate.completed++;
        return;
      }

      menu.restaurant ??= $(menu.source === "wolt" ? "h1" : "h1,h2").first().text().trim();
      if (menu.source === "glovo") {
        saveMenu(menu, parseGlovo($, menu));
        return;
      }

      const offers = parseWolt($, menu);
      if (offers.length) {
        saveMenu(menu, offers);
        return;
      }

      const sections = woltSections($, menu.url);
      if (!sections.length) {
        saveMenu(menu, parseWoltProductGrid($, menu, ""));
        return;
      }

      woltCategoryMenus.set(menu.url, { expected: sections.length, completed: 0, offers: new Map() });
      await crawler.addRequests(sections.map(([url, category]) => ({
        url,
        userData: { ...menu, category },
      })));
    },
  }, configuration());
  runs.push(crawler.run(htmlMenus.map((menu) => ({ url: menu.url, userData: menu }))));
}
if (browserMenus.length) {
  const crawler = new PlaywrightCrawler({
    ...options,
    maxConcurrency: 2,
    navigationTimeoutSecs: 20,
    requestHandlerTimeoutSecs: 35,
    launchContext: { launchOptions: { headless: true, args: ["--disable-quic"] } },
    preNavigationHooks: [skipUnusedBrowserAssets],
    async requestHandler({ request, page, parseWithCheerio }) {
      await page.locator("app-root").getByText(/\d+[.,]\d{2}\s*RON/).first()
        .waitFor({ timeout: 20_000 });
      const $ = await parseWithCheerio();
      const menu = request.userData;
      menu.restaurant ??= $("h1").first().text().trim();
      saveMenu(menu, parseIasi($, menu));
    },
  }, configuration());
  runs.push(crawler.run(browserMenus.map((menu) => ({ url: menu.url, userData: menu }))));
}
for (const result of await Promise.allSettled(runs)) {
  if (result.status === "rejected") console.error(result.reason);
}

for (const [url, menu] of woltCategoryMenus) {
  if (menu.completed === menu.expected) parsed.set(url, [...menu.offers.values()]);
}

const checkedAt = new Date().toISOString();
const localFile = ".catalog/iasi.json";
const seed = JSON.parse(await readFile("data/catalog.json", "utf8"));
let local = seed;
try {
  local = JSON.parse(await readFile(localFile, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const mongo = process.env.MONGODB_URI ? new MongoClient(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 5_000,
}) : null;
try {
  const collection = mongo?.db(process.env.MONGODB_DB || "pofta").collection("catalogs");
  const snapshots = new Map(local.map((catalog) => [catalog.source, catalog]));
  for (const source of new Set(active.map((menu) => menu.source))) {
    const sourceMenus = active.filter((menu) => menu.source === source);
    const previous = await collection?.findOne({ source }) ?? snapshots.get(source);
    const previousOffers = previous?.offers ?? [];
    const freshOffers = sourceMenus.flatMap(({ url }) =>
      (parsed.get(url) ?? []).map((offer) => ({ ...offer, updatedAt: checkedAt })));
    const offers = [...previousOffers.filter((offer) => !parsed.has(offer.url)), ...freshOffers];
    const successfulMenus = sourceMenus.filter(({ url }) => parsed.has(url)).length;
    const updatedAt = successfulMenus === sourceMenus.length
      ? checkedAt
      : previous?.updatedAt ?? null;
    const catalog = {
      source,
      checkedAt,
      updatedAt,
      expectedMenus: sourceMenus.length,
      successfulMenus,
      offers,
    };
    if (collection) {
      await collection.createIndex({ source: 1 }, { unique: true });
      await collection.updateOne({ source }, { $set: catalog }, { upsert: true });
    } else {
      snapshots.set(source, catalog);
    }
    console.log(`${source}: ${successfulMenus}/${sourceMenus.length} meniuri actualizate, ${catalog.offers.length} oferte disponibile.`);
    if (!discovered.has(source) || successfulMenus !== sourceMenus.length) process.exitCode = 1;
  }
  if (!collection) {
    await mkdir(".catalog", { recursive: true });
    const temporaryFile = `${localFile}.${randomUUID()}.tmp`;
    await writeFile(temporaryFile, JSON.stringify([...snapshots.values()]));
    await rename(temporaryFile, localFile);
  }
} finally {
  await mongo?.close();
}
