import { createHash } from "node:crypto";
import { load } from "cheerio";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler, playwrightBrowserPool } from "@crawlee/playwright";
import { collectRenderedSearch } from "./search-pagination.mjs";
import { clothingAccessState } from "./clothing-access.mjs";
import { matchesMarketplaceTitle, parseMarketplacePrice } from "./live-marketplace-search.mjs";

const stores = {
  emag: { name: "eMAG", origin: "https://www.emag.ro", cards: ".card-item", title: ".card-v2-title", price: ".product-new-price", stock: ".card-estimate-placeholder" },
  altex: { name: "Altex", origin: "https://altex.ro", cards: ".Product", title: ".Product-name", price: ".Price-int", stock: "" },
  flanco: { name: "Flanco", origin: "https://www.flanco.ro", cards: "li.product-item", title: ".product-item-link", price: '.price-final_price .special-price .price, .price-final_price .singlePrice .price', stock: ".stock" },
  evomag: { name: "evoMAG", origin: "https://www.evomag.ro", cards: ".nice_product_container", title: ".npi_name a", price: ".npi_price p", stock: ".npi_stock" },
  pcgarage: { name: "PC Garage", origin: "https://www.pcgarage.ro", cards: ".product_box", title: ".product_box_name a", price: ".pb-price .price", stock: ".product_box_availability" },
};
const queues = new Map();
const clean = (text = "") => text.replace(/\s+/g, " ").trim();

export function electronicsCondition(value) {
  const text = value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  if (/resigilat|desigilat|open.?box/.test(text)) return "open-box";
  if (/reconditionat|refurbished/.test(text)) return "refurbished";
  if (/second.hand|utilizat|usedcondition/.test(text)) return "used";
  if (/newcondition|^nou$/.test(text)) return "new";
  return "unknown";
}

export function validGtin(value) {
  const digits = String(value ?? "").trim();
  if (!/^(?:\d{8}|\d{12,14})$/.test(digits) || /^0+$/.test(digits)) return undefined;
  const sum = digits.slice(0, -1).split("").reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 1 : 3), 0);
  return (10 - sum % 10) % 10 === Number(digits.at(-1)) ? digits : undefined;
}

function linkedProducts($) {
  const products = new Map();
  function walk(value) {
    if (!value || typeof value !== "object") return;
    if ((Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]]).includes("Product")) {
      const offer = Array.isArray(value.offers) ? value.offers[0] : value.offers;
      if (value.url || offer?.url) products.set((value.url ?? offer.url).split("?")[0], value);
    }
    for (const child of Object.values(value)) if (typeof child === "object") {
      if (Array.isArray(child)) child.forEach(walk); else walk(child);
    }
  }
  $('script[type="application/ld+json"]').each((_, node) => { try { walk(JSON.parse($(node).text())); } catch { /* Optional metadata can be malformed. */ } });
  return products;
}

export function parseElectronicsMetadata($, url) {
  const data = linkedProducts($).get(url.split("?")[0]);
  if (!data) return {};
  const offer = Array.isArray(data.offers) ? data.offers[0] : data.offers;
  const brand = typeof data.brand === "string" ? data.brand : data.brand?.name;
  const seller = typeof offer?.seller === "string" ? offer.seller : offer?.seller?.name;
  const ean = validGtin(data.gtin13 ?? data.gtin ?? data.gtin14 ?? data.gtin12);
  const mpn = clean(data.mpn);
  const condition = electronicsCondition(data.itemCondition ?? offer?.itemCondition ?? "");
  return { ...(ean ? { ean } : {}), ...(mpn ? { mpn } : {}), ...(brand ? { brand } : {}), ...(seller ? { seller } : {}), ...(condition !== "unknown" ? { condition } : {}) };
}

function priceText($, node) {
  const clone = node.clone();
  clone.find("sup").each((_, sup) => { if (!/^[,.]/.test(clean($(sup).text())) && !/[,.]$/.test(clean(sup.previousSibling?.data ?? ""))) $(sup).prepend(","); });
  return clean(clone.text());
}

export function parseElectronicsProducts($, source, query, pageUrl) {
  const store = stores[source];
  const metadata = linkedProducts($);
  const offers = new Map();
  $(store.cards).each((_, element) => {
    const card = $(element);
    const title = card.find(store.title).first();
    const name = clean(title.text());
    const link = title.is("a") ? title : title.closest("a");
    const href = link.attr("href");
    if (!name || !href || !URL.canParse(href, pageUrl)) return;
    const url = new URL(href, pageUrl);
    if (url.origin !== store.origin) return;
    if (!matchesMarketplaceTitle(name, query) && !matchesMarketplaceTitle(decodeURIComponent(url.pathname).replace(/[-/]/g, " "), query)) return;
    url.search = ""; url.hash = "";
    let priceNode = card.find(store.price).first();
    if (source === "altex") priceNode = priceNode.parent();
    const price = parseMarketplacePrice(priceText($, priceNode));
    if (!price) return;
    const data = metadata.get(url.href) ?? {};
    const dataOffer = Array.isArray(data.offers) ? data.offers[0] : data.offers;
    const brand = typeof data.brand === "string" ? data.brand : data.brand?.name;
    const ean = validGtin(data.gtin13 ?? data.gtin ?? data.gtin14 ?? data.gtin12 ?? card.attr("data-ean") ?? card.find('[itemprop="gtin13"]').attr("content"));
    const mpn = clean(data.mpn ?? card.find('[itemprop="mpn"]').attr("content"));
    const condition = electronicsCondition(`${name} ${data.itemCondition ?? dataOffer?.itemCondition ?? ""}`);
    const seller = typeof dataOffer?.seller === "string" ? dataOffer.seller : dataOffer?.seller?.name;
    const rawImage = card.find('img[src^="https://"],img[data-src^="https://"]').first();
    const imageSrc = rawImage.attr("data-src") || rawImage.attr("src");
    const availability = clean(store.stock ? card.find(store.stock).first().text() : card.text().match(/stoc epuizat|nu este in stoc|indisponibil|in stoc|în stoc|precomand[ăa]/i)?.[0]);
    const offer = {
      id: createHash("sha256").update(`${source}:${url.href}:${condition}:${seller ?? ""}`).digest("hex").slice(0, 24),
      source, restaurant: store.name, name, category: "", ...price, url: url.href,
      image: imageSrc ?? null, updatedAt: new Date().toISOString(), condition,
      ...(seller ? { seller } : {}), ...(availability ? { availability } : {}),
      ...(ean ? { ean } : {}), ...(mpn ? { mpn } : {}), ...(brand ? { brand } : {}),
    };
    offers.set(offer.id, offer);
  });
  return [...offers.values()];
}

async function collect(source, query, searchUrl, signal, onProgress) {
  const store = stores[source];
  let result = { offers: [], checkedPages: 0, coverage: "partial", access: "unreadable" };
  const pool = playwrightBrowserPool({ useFingerprints: false, launchContext: { launchOptions: { headless: process.env.ELECTRONICS_HEADLESS === "1", timeout: 15000, args: ["--disable-gpu", "--disable-quic"] } } });
  const crawler = new PlaywrightCrawler({
    browserPool: pool, maxConcurrency: 1, maxRequestsPerCrawl: 1, maxRequestRetries: 0,
    navigationTimeoutSecs: 20, requestHandlerTimeoutSecs: 900, retryOnBlocked: false,
    preNavigationHooks: [async ({ page }) => {
      signal.throwIfAborted();
      const close = () => { void page.close().catch(() => undefined); };
      signal.addEventListener("abort", close, { once: true });
      page.once("close", () => signal.removeEventListener("abort", close));
    }],
    async requestHandler({ page, parseWithCheerio, response }) {
      let note;
      let currentStatus = response?.status();
      const details = new Map();
      const seen = new Set();
      const pending = [];
      const workers = new Set();
      const merge = (offers) => offers.map((offer) => ({ ...offer, ...details.get(offer.url) }));
      const scheduleDetails = (offers) => {
        if (process.env.ELECTRONICS_DETAILS === "0") return;
        for (const offer of offers) if (!seen.has(offer.url)) { seen.add(offer.url); pending.push(offer); }
        while (workers.size < 2 && pending.length) {
          const worker = (async () => {
            while (pending.length && !signal.aborted) {
              const offer = pending.shift();
              try {
                const detail = await page.request.get(offer.url, { timeout: 5000 });
                if (!detail.ok() || new URL(detail.url()).origin !== store.origin) continue;
                const metadata = parseElectronicsMetadata(load(await detail.text()), offer.url);
                // A missing detail field never overwrites a known listing field.
                if (offer.condition !== "unknown") delete metadata.condition;
                details.set(offer.url, metadata);
                if (result.coverage === "collecting") {
                  result = { ...result, offers: merge(result.offers) };
                  onProgress?.(result);
                }
              } catch { /* Optional metadata does not discard the listing. */ }
            }
          })();
          workers.add(worker);
          void worker.finally(() => workers.delete(worker));
        }
      };
      await page.waitForSelector(store.cards, { timeout: 7000, state: "attached" }).catch(() => undefined);
      if (source === "flanco" && new URL(page.url()).pathname.startsWith("/brands/")) {
        const category = "https://www.flanco.ro/gaming/console-hardware/playstation-5.html";
        if (category && /^(?:play\s*station\s*5|ps\s*5)$/i.test(query.trim())) {
          currentStatus = (await page.goto(category, { waitUntil: "domcontentloaded", timeout: 20000 }))?.status();
          note = "Flanco a redirecționat căutarea; sunt afișate consolele din categoria PlayStation 5.";
        } else return;
      }
      await page.getByRole("button", { name: /^(Refuză toate|Respinge toate|Doar necesare|Reject all)$/i }).first().click({ timeout: 1000 }).catch(() => undefined);
      await page.waitForSelector(store.cards, { timeout: 7000, state: "attached" }).catch(() => undefined);
      const html = await page.content();
      const access = clothingAccessState(page.url(), currentStatus, html)
        ?? (!await page.locator(store.cards).count() && /cf-chl|challenge-platform|Just a moment/i.test(html) ? "verification" : undefined);
      if (access) { result = { ...result, access, ...(note ? { note } : {}) }; return; }
      const initial = parseElectronicsProducts(await parseWithCheerio(), source, query, page.url());
      if (!initial.length && !await page.locator(store.cards).count()) {
        if (/niciun (?:produs|rezultat)|nu (?:am|s-au) g[ăa]sit|0 (?:produse|rezultate)/i.test(await page.locator("body").innerText())) result = { offers: [], checkedPages: 1, coverage: "complete" };
        return;
      }
      const batch = await collectRenderedSearch({
        page, signal, cards: store.cards,
        parse: async () => parseElectronicsProducts(await parseWithCheerio(), source, query, page.url()),
        publish(offers, checkedPages) {
          result = { offers: merge(offers), checkedPages, coverage: "collecting", ...(note ? { note } : {}) };
          onProgress?.(result);
          scheduleDetails(offers);
        },
        next: async () => {
          const $ = await parseWithCheerio();
          const link = $('a[rel="next"],a[aria-label="Next"],a[aria-label="Pagina urmatoare"],a.action.next').first();
          return link.attr("href") ?? $('a').filter((_, el) => clean($(el).text()) === "Pagina urmatoare").first().attr("href") ?? null;
        },
      });
      await Promise.all([...workers]);
      result = { offers: merge(batch.offers), checkedPages: batch.checkedPages, coverage: batch.exhausted && !note ? "complete" : "partial", ...(batch.access ? { access: batch.access } : {}), ...(note ? { note } : {}) };
    },
    failedRequestHandler({ page, request }, error) {
      result = { ...result, coverage: "partial", access: clothingAccessState(page?.url() ?? request.url) ?? (/403|401|429/.test(error.message) ? "blocked" : "unreadable") };
    },
  }, new Configuration({ persistStorage: false }));
  const stop = () => crawler.stop("Search cancelled");
  signal.addEventListener("abort", stop, { once: true });
  try { signal.throwIfAborted(); await crawler.run([searchUrl]); return result; }
  finally { signal.removeEventListener("abort", stop); await pool.destroy(); }
}

export function searchElectronics(source, query, searchUrl, signal, onProgress) {
  const job = (queues.get(source) ?? Promise.resolve()).then(() => collect(source, query, searchUrl, signal, onProgress));
  queues.set(source, job.then(() => undefined, () => undefined));
  return job;
}
