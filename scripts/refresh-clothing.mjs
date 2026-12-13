import { randomUUID, createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import { CheerioCrawler } from "@crawlee/cheerio";
import { PlaywrightCrawler } from "@crawlee/playwright";
import { Configuration } from "@crawlee/core";
import { MongoClient } from "mongodb";
import { clothingCategories, loadZaraImages, parseClothingCards } from "./clothing-categories.mjs";
import { parseClothingProducts } from "./live-clothing-search.mjs";
import { clothingAccessState } from "./clothing-access.mjs";

for (const filename of [".env.local", ".env"]) {
  try {
    loadEnvFile(filename);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

const requested = process.argv.slice(2).find((arg) => arg !== "--local");
if (requested && !Object.hasOwn(clothingCategories, requested)) {
  throw new Error("Sursă necunoscută. Opțiuni: zara, temu, shein.");
}

const categoryNames = { polo: "tricou polo", jeans: "blugi jeans denim" };
const jobs = Object.entries(clothingCategories)
  .filter(([source]) => !requested || requested === source)
  .flatMap(([source, store]) => Object.entries(store.pages).map(([category, path]) => ({
    source,
    category,
    store,
    url: new URL(path, store.origin).href,
  })));
const mongo = process.env.MONGODB_URI && !process.argv.includes("--local")
  ? new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5_000 })
  : null;
const collection = mongo?.db(process.env.MONGODB_DB || "pofta").collection("clothingCatalogs");

try {
  for (const { source, category, store, url } of jobs) {
    if (source === "shein" && process.env.SHEIN_CRAWL_ALLOWED !== "1") {
      console.warn("SHEIN: importul necesită acces autorizat.");
      process.exitCode = 1;
      break;
    }

    const updatedAt = new Date().toISOString();
    const offers = new Map();
    let responseDetails = "";
    const options = {
      maxConcurrency: 1,
      maxRequestsPerCrawl: 1,
      maxRequestRetries: 0,
      navigationTimeoutSecs: 12,
      respectRobotsTxtFile: true,
      retryOnBlocked: false,
      requestHandler({ $, body, request, response }) {
        const loadedUrl = request.loadedUrl ?? url;
        const status = response.status;
        responseDetails = `HTTP ${status}, ${$("title").text().trim().slice(0, 100)}`;
        const access = clothingAccessState(loadedUrl, status, String(body));
        if (access) {
          responseDetails = `HTTP ${status}, acces ${access}`;
          return;
        }
        if (status < 200 || status >= 300) return;
        if (new URL(loadedUrl).origin !== store.origin || /\/login|\/risk\//.test(new URL(loadedUrl).pathname)) return;
        const rawOffers = [
          ...parseClothingProducts($, source, store.name, loadedUrl),
          ...parseClothingCards($, source, loadedUrl),
        ];
        for (const offer of rawOffers) {
          const productUrl = new URL(offer.url);
          if (!store.productPath.test(productUrl.pathname)) continue;
          if (category === "polo" && !/\bpolo\b/i.test(offer.name)) continue;
          if (category === "jeans" && !/\b(?:blugi|jeans)\b/i.test(offer.name)) continue;
          productUrl.search = "";
          productUrl.hash = "";
          if (offers.has(productUrl.href)) continue;
          const image = offer.image && URL.canParse(offer.image, loadedUrl) ? new URL(offer.image, loadedUrl) : null;
          offers.set(productUrl.href, {
            id: createHash("sha256").update(productUrl.href).digest("hex").slice(0, 24),
            source,
            restaurant: store.name,
            name: offer.name,
            category: categoryNames[category],
            priceBani: offer.priceBani,
            url: productUrl.href,
            image: image?.protocol === "https:" ? image.href : null,
            updatedAt,
          });
        }
      },
      failedRequestHandler(_context, error) {
        responseDetails = error.message;
      },
    };
    const configuration = new Configuration({ persistStorage: false });
    const crawler = source === "zara" && process.env.CLOTHING_HEADED === "1"
      ? new PlaywrightCrawler({
        ...options,
        requestHandlerTimeoutSecs: 180,
        launchContext: {
          launchOptions: { headless: false, timeout: 15_000, args: ["--disable-gpu", "--disable-quic"] },
        },
        async requestHandler({ page, parseWithCheerio, response, request }) {
          await page.waitForSelector(".product-grid-product-info__name", { timeout: 5_000 }).catch(() => undefined);
          await loadZaraImages(page);
          options.requestHandler({
            $: await parseWithCheerio(),
            body: await page.content(),
            request,
            response: { status: response?.status() ?? 0 },
          });
        },
      }, configuration)
      : new CheerioCrawler(options, configuration);
    try {
      await crawler.run([{ url }]);
      if (!offers.size) throw new Error(`Pagina nu a furnizat produse cu preț verificabil în lei. ${responseDetails}`);
      const id = `${source}-${category}`;
      const snapshot = { source, category, updatedAt, offers: [...offers.values()] };
      if (collection) {
        await collection.replaceOne({ _id: id }, { _id: id, ...snapshot }, { upsert: true });
      } else {
        await mkdir(".catalog", { recursive: true });
        const path = `.catalog/clothing-${id}.json`;
        const temporary = `${path}.${randomUUID()}.tmp`;
        await writeFile(temporary, JSON.stringify(snapshot));
        await rename(temporary, path);
      }
      console.log(`${store.name} · ${category}: ${offers.size} produse.`);
    } catch (error) {
      console.error(`${store.name} · ${category}: ${error.message}`);
      process.exitCode = 1;
    }
  }
} finally {
  await mongo?.close();
}
