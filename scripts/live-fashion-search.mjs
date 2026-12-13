import { createHash } from "node:crypto";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler, playwrightBrowserPool } from "@crawlee/playwright";
import { collectRenderedSearch } from "./search-pagination.mjs";
import { clothingAccessState } from "./clothing-access.mjs";

const stores = {
  hm: { name: "H&M", origin: "https://www2.hm.com", product: /\/productpage\.\d+\.html$/ },
  bershka: { name: "Bershka", origin: "https://www.bershka.com", product: /-c\d+p\d+\.html$/ },
  massimodutti: { name: "Massimo Dutti", origin: "https://www.massimodutti.com", product: /-l\d+$/ },
};
const queues = new Map();

function priceInBani(value) {
  const match = value.match(/(\d[\d.\s]*)(?:,(\d{2}))?\s*(?:LEI|RON)/i);
  if (!match) return null;
  const amount = Number(match[1].replace(/[.\s]/g, "")) * 100 + Number(match[2] ?? 0);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

export function parseFashionProducts($, source, pageUrl) {
  const store = stores[source];
  const offers = new Map();
  const links = source === "hm" ? $("article[data-articlecode]")
    : source === "massimodutti" ? $("products-grid-search a[href]") : $("a[href]");
  links.each((_, element) => {
    const root = $(element);
    const link = source === "hm" ? root.find('a[href*="productpage"]').first() : root;
    const href = link.attr("href");
    if (!URL.canParse(href, pageUrl)) return;
    const url = new URL(href, pageUrl);
    if (url.origin !== store.origin || !store.product.test(url.pathname)) return;
    // Massimo's pelement identifies the colour/product variant counted in search totals.
    const variant = source === "massimodutti" ? url.searchParams.get("pelement") : null;
    url.search = "";
    if (variant && /^\d+$/.test(variant)) url.searchParams.set("pelement", variant);
    url.hash = "";
    if (offers.has(url.href)) return;

    for (let card = root; card.length && !card.is("body,main,html"); card = card.parent()) {
      const other = card.find("a[href]").toArray().some((entry) => {
        const href = $(entry).attr("href");
        if (!URL.canParse(href, pageUrl)) return false;
        const candidate = new URL(href, pageUrl);
        return candidate.origin === store.origin && store.product.test(candidate.pathname) && candidate.pathname !== url.pathname;
      });
      if (other) break;
      let priceText = card.text();
      if (source === "hm") {
        const details = card.find('[data-testid="product-details"]');
        const prices = details.find("h3").parent().siblings("p").first();
        const memberOffer = /ofert[ăa].{0,30}membri/i.test(card.text());
        priceText = memberOffer ? prices.find("del").first().text() : prices.children().first().text();
      } else if (source === "bershka") {
        // A matching set lists a price range for separate items, not one purchasable product.
        if (/interval de prețuri/i.test(card.text())) break;
        priceText = card.find('[data-qa-anchor="productItemPrice"]').first().text();
      } else if (source === "massimodutti") {
        priceText = card.find('formatted-price-detail span[aria-label^="Preț redus:"]').last().text()
          || card.find('formatted-price-detail span[aria-label^="Preț:"]').last().text();
      }
      const priceBani = priceInBani(priceText);
      if (!priceBani) continue;
      const name = card.find('[data-qa-anchor="productItemText"]').first().text().trim()
        || card.find(".product-title").first().text().trim()
        || card.find("h3,h2").first().text().trim()
        || link.attr("title") || link.text().trim() || link.find("img").attr("alt");
      if (!name) continue;
      const rawImage = card.find('img[src^="https://"],img[src^="//"]').first().attr("src")
        || card.find('img[data-original^="https://"]').first().attr("data-original")
        || card.find('img[srcset^="https://"]').first().attr("srcset")?.split(/[ ,]/)[0];
      const image = rawImage && URL.canParse(rawImage, pageUrl) ? new URL(rawImage, pageUrl) : null;
      if (source === "massimodutti" && image?.hostname === "static.massimodutti.net") image.searchParams.set("w", "600");
      offers.set(url.href, {
        id: createHash("sha256").update(url.href).digest("hex").slice(0, 24),
        source,
        restaurant: store.name,
        name,
        category: "",
        priceBani,
        currency: "RON",
        url: url.href,
        image: image?.protocol === "https:" ? image.href : null,
        updatedAt: new Date().toISOString(),
      });
      break;
    }
  });
  return [...offers.values()];
}

async function collect(source, searchUrl, signal, onProgress) {
  const allOffers = new Map();
  let checkedPages = 0;
  let totalAvailable;
  const sectionsRead = [];
  const report = (coverage = "collecting") => {
    result = { offers: [...allOffers.values()], checkedPages, coverage, sections: [...sectionsRead], ...(totalAvailable !== undefined ? { totalAvailable } : {}) };
    onProgress?.(result);
  };
  let result = { offers: [], checkedPages: 0, access: /** @type {const} */ ("unreadable") };
  const browserPool = playwrightBrowserPool({
    useFingerprints: false,
    launchContext: { launchOptions: { headless: process.env.CLOTHING_HEADLESS === "1", timeout: 15_000, args: ["--disable-gpu", "--disable-quic"] } },
  });
  const crawler = new PlaywrightCrawler({
    maxConcurrency: 1,
    maxRequestsPerCrawl: 1,
    maxRequestRetries: 0,
    navigationTimeoutSecs: 15,
    requestHandlerTimeoutSecs: 900,
    retryOnBlocked: false,
    browserPool,
    preNavigationHooks: [async ({ page }) => {
      signal.throwIfAborted();
      const close = () => { void page.close().catch(() => undefined); };
      signal.addEventListener("abort", close, { once: true });
      page.once("close", () => signal.removeEventListener("abort", close));
    }],
    async requestHandler({ page, parseWithCheerio, response }) {
      if (source === "massimodutti") {
        const query = new URL(searchUrl).searchParams.get("searchTerm");
        if (!query) return;
        await page.locator('#onetrust-reject-all-handler').click({ timeout: 3000 }).catch(() => undefined);
        const input = page.locator('#searchInput-search');
        // The first interaction hydrates this form and can reset its initial value.
        await input.fill(query, { timeout: 4000 });
        await page.waitForTimeout(5000);
        const searched = page.waitForResponse((response) => {
          const url = new URL(response.url());
          return /\/search\/store\/\d+\/query$/.test(url.pathname)
            && url.searchParams.get("query") === query && response.ok();
        }, { timeout: 10_000 }).catch(() => null);
        await input.fill(query);
        await input.press("Enter");
        if (!await searched) return;
        await page.waitForSelector('products-grid-search product-card, .no-results', { timeout: 5000 }).catch(() => undefined);
      }
      if (source === "bershka") {
        await page.locator('#onetrust-reject-all-handler').click({ timeout: 2500 }).catch(() => undefined);
        await page.locator('[data-qa-anchor="saveLocation"]').click({ timeout: 2500 }).catch(() => undefined);
      }
      const cards = source === "hm" ? "article[data-articlecode]" : source === "bershka"
        ? '[data-qa-anchor="searchProductCard"]' : 'products-grid-search product-card';
      await page.waitForSelector(cards, { timeout: 10_000 }).catch(() => undefined);
      const access = clothingAccessState(page.url(), response?.status(), await page.content());
      if (access) { result = { ...result, access }; return; }
      const sections = source === "massimodutti" ? ["#tabWomen", "#tabMen"] : [null];
      if (source === "massimodutti") {
        totalAvailable = 0;
        for (const section of sections) {
          const count = (await page.locator(section).textContent().catch(() => ""))?.match(/\[(\d+)\]/);
          if (count) totalAvailable += Number(count[1]);
        }
      } else {
        const text = await page.locator("body").innerText();
        const match = text.match(source === "hm" ? /([\d .]+) produse/i : /([\d .]+) REZULTATE/i);
        if (match) totalAvailable = Number(match[1].replace(/[ .]/g, ""));
      }
      let exhausted = true;
      for (const section of sections) {
        let expected;
        if (section) {
          const tab = page.locator(section);
          if (!await tab.count()) { exhausted = false; continue; }
          expected = Number((await tab.textContent())?.match(/\[(\d+)\]/)?.[1]);
          if (!expected) continue;
          if (await tab.getAttribute("aria-selected") !== "true") {
            await tab.click();
            await page.waitForTimeout(1200);
          }
        } else expected = totalAvailable;
        const batch = await collectRenderedSearch({
          page, signal, cards, expected,
          parse: async () => parseFashionProducts(await parseWithCheerio(), source, page.url()),
          publish(offers, pages) {
            for (const offer of offers) allOffers.set(offer.id, offer);
            checkedPages = Math.max(checkedPages, pages);
            report();
          },
          next: source === "hm" ? async () => {
            const button = page.locator('[data-elid="pagination-hybrid-button"], [data-elid="pagination-next-page-button"]').filter({ visible: true }).first();
            return await button.count() && await button.getAttribute("aria-disabled") !== "true" && await button.isEnabled() ? button : null;
          } : undefined,
        });
        exhausted &&= batch.exhausted;
        if (section) sectionsRead.push({ name: section === "#tabWomen" ? "Femei" : "Bărbați", collected: batch.offers.length, totalAvailable: expected });
        checkedPages += 1;
      }
      report(exhausted ? "complete" : "partial");
    },
    failedRequestHandler({ request, page }, error) {
      const access = clothingAccessState(page?.url() ?? request.loadedUrl ?? request.url)
        ?? (/403|401|429/i.test(error.message) ? "blocked" : "unreadable");
      result = { ...result, access, coverage: "partial" };
    },
  }, new Configuration({ persistStorage: false }));
  const stop = () => crawler.stop("Search cancelled");
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    await crawler.run([searchUrl]);
    return result;
  } finally {
    signal.removeEventListener("abort", stop);
    await browserPool.destroy();
  }
}

export async function searchFashionStore(source, searchUrl, signal, onProgress) {
  const job = (queues.get(source) ?? Promise.resolve()).then(() => {
    signal.throwIfAborted();
    return collect(source, searchUrl, signal, onProgress);
  });
  queues.set(source, job.then(() => undefined, () => undefined));
  return job;
}
