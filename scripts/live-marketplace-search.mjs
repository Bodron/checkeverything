import { collectRenderedSearch } from "./search-pagination.mjs";
import { createHash } from "node:crypto";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler, playwrightBrowserPool } from "@crawlee/playwright";
import { clothingAccessState } from "./clothing-access.mjs";

const stores = {
  olx: { name: "OLX", origin: "https://www.olx.ro", cards: '[data-testid="l-card"]', links: 'a[href*="/d/oferta/"]' },
  autovit: { name: "Autovit", origin: "https://www.autovit.ro", cards: 'h2 a[href*="/anunt/"]', links: 'h2 a[href*="/anunt/"]' },
  lajumate: { name: "LaJumate", origin: "https://lajumate.ro", cards: 'a[href^="/ad/"]', links: 'a[href^="/ad/"]' },
  facebook: { name: "Facebook Marketplace", origin: "https://www.facebook.com", cards: 'a[href*="/marketplace/item/"]', links: 'a[href*="/marketplace/item/"]' },
};
const queues = new Map();
const clean = (text) => text.replace(/\s+/g, " ").trim();
const normalize = (text) => clean(text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " "));

export function matchesMarketplaceTitle(title, query) {
  const canonical = (text) => normalize(text)
    .replace(/\b(?:play\s*station\s*|ps\s*)([1-5])\b/g, "playstation$1");
  const words = canonical(title).split(" ");
  return canonical(query).split(" ").every((word) => words.some((candidate) =>
    candidate === word || (!/^\d+$/.test(word) && !/^playstation\d$/.test(word) && candidate.startsWith(word))));
}

export function parseMarketplacePrice(text) {
  if (/^\s*gratuit\s*$/i.test(text)) return { priceBani: 0, currency: "RON" };
  const match = clean(text).match(/^(\d[\d .,]*?)\s*(lei|ron|eur|€)(?:\s|$)/i);
  if (!match) return null;
  let value = match[1].replace(/\s/g, "");
  // Romanian listings use a decimal comma; a final two-digit dot also occurs on Facebook.
  const decimal = /[,.](\d{2})$/.exec(value);
  const cents = decimal ? Number(decimal[1]) : 0;
  if (decimal) value = value.slice(0, decimal.index);
  const amount = Number(value.replace(/[.,]/g, "")) * 100 + cents;
  if (!Number.isSafeInteger(amount) || amount < 0) return null;
  return { priceBani: amount, currency: /eur|€/i.test(match[2]) ? "EUR" : "RON" };
}

export function parseMarketplaceProducts($, source, query, pageUrl) {
  const store = stores[source];
  let roots = $(store.cards);
  // The next grid is general recommendations, not search results.
  if (source === "lajumate") roots = roots.first().parent().find(store.cards);
  const offers = new Map();
  roots.each((_, element) => {
    const root = $(element);
    const card = source === "autovit" ? root.closest("section") : root;
    const link = root.is("a") ? root : card.find(store.links).first();
    const href = link.attr("href");
    if (!href || !URL.canParse(href, pageUrl)) return;
    const url = new URL(href, pageUrl);
    if (url.origin !== store.origin) return;
    url.search = "";
    url.hash = "";
    if (offers.has(url.href)) return;
    let name, priceText, location;
    if (source === "olx") {
      name = clean(card.find('[data-testid="card-title-link"]').text());
      priceText = clean(card.find('[data-testid="ad-price"]').text());
      location = clean(card.find('[data-testid="location-date"]').text()).split(" - ")[0];
    } else if (source === "autovit") {
      name = clean(link.text());
      const price = card.find("h3").first();
      priceText = `${clean(price.text())} ${clean(price.next("p").text())}`;
      location = clean(card.find('p').filter((_, item) => /^[^()]+\([^()]+\)$/.test(clean($(item).text()))).first().text());
    } else if (source === "lajumate") {
      const heading = card.find("h2").first();
      name = clean(heading.text());
      priceText = clean(heading.next("div").text());
      location = clean(card.find('div[class*="text-label-sm"]').first().text());
    } else {
      const texts = card.find('span[dir="auto"]').map((_, item) => clean($(item).text())).get();
      // Name and location are the last two fields; the first price is the current one.
      name = texts.at(-2);
      location = texts.at(-1);
      priceText = texts.find((text) => parseMarketplacePrice(text)) ?? "";
    }
    const price = parseMarketplacePrice(priceText);
    if (!name || !price || !matchesMarketplaceTitle(name, query)) return;
    const imageSrc = card.find("img").filter((_, item) => {
      const image = $(item);
      return !/heart|logo|avatar/i.test(image.attr("alt") ?? "") && !/test-banner|placeholder/i.test(image.attr("src") ?? "");
    }).first().attr("src");
    const image = imageSrc && URL.canParse(imageSrc, pageUrl) ? new URL(imageSrc, pageUrl) : null;
    offers.set(url.href, {
      id: createHash("sha256").update(`${source}:${url.href}`).digest("hex").slice(0, 24),
      source, restaurant: store.name, name, category: "", ...price,
      url: url.href, image: image?.protocol === "https:" ? image.href : null,
      ...(location ? { location } : {}), updatedAt: new Date().toISOString(),
    });
  });
  return [...offers.values()];
}

async function collect(source, query, searchUrl, signal, onProgress) {
  const store = stores[source];
  const note = source === "facebook" ? "Zona București, raza afișată de Facebook."
    : source === "autovit" ? "Anunțuri auto. Prețurile sunt cele brute afișate." : undefined;
  let result = { offers: [], checkedPages: 0, access: /** @type {const} */ ("unreadable"), ...(note ? { note } : {}) };
  const browserPool = playwrightBrowserPool({
    useFingerprints: false,
    launchContext: { launchOptions: { headless: process.env.MARKETPLACE_HEADLESS === "1", timeout: 15_000, args: ["--disable-gpu", "--disable-quic"] } },
  });
  const crawler = new PlaywrightCrawler({
    maxConcurrency: 1, maxRequestsPerCrawl: 1, maxRequestRetries: 0,
    navigationTimeoutSecs: 18, requestHandlerTimeoutSecs: 900, retryOnBlocked: false,
    browserPool,
    preNavigationHooks: [async ({ page }) => {
      signal.throwIfAborted();
      const close = () => { void page.close().catch(() => undefined); };
      signal.addEventListener("abort", close, { once: true });
      page.once("close", () => signal.removeEventListener("abort", close));
    }],
    async requestHandler({ page, parseWithCheerio, response }) {
      if (source !== "facebook") {
        await page.locator('#onetrust-reject-all-handler').click({ timeout: 2000 }).catch(() => undefined);
      }
      if (source === "facebook") {
        // A fresh anonymous browser can receive a cookie consent screen first.
        await page.getByRole("button", { name: /Only allow essential cookies|(?:Refuză|Respinge|Respingere) (?:modulele cookie|module cookie|cookie-urile) opționale|(?:Decline|Reject)(?: all)? optional cookies/i }).first()
          .click({ timeout: 2000 }).catch(() => undefined);
      }
      await page.waitForSelector(store.cards, { timeout: 6500, state: "attached" }).catch(() => undefined);
      // These sites insert listing shells before hydrating the title and price.
      const cardsReady = await page.waitForFunction(({ selector, source }) => {
        return Array.from(document.querySelectorAll(selector)).some((card) => {
          if (source === "facebook") return card.querySelectorAll('span[dir="auto"]').length >= 3
            && /\d[\d\s.,]*(?:RON|lei|€)/i.test(card.textContent ?? "");
          if (source === "olx") return Boolean(card.querySelector('[data-testid="card-title-link"]')?.textContent?.trim())
            && Boolean(card.querySelector('[data-testid="ad-price"]')?.textContent?.trim());
          return Boolean(card.textContent?.trim());
        });
      }, { selector: store.cards, source }, { timeout: 6500 }).then(() => true, () => false);
      signal.throwIfAborted();
      const $ = await parseWithCheerio();
      const offers = parseMarketplaceProducts($, source, query, page.url());
      const body = await page.locator("body").innerText();
      const access = clothingAccessState(page.url(), response?.status(), await page.content());
      const empty = /nu (?:am|s-au) g[ăa]sit|nu exist[ăa] (?:anun|rezult)|niciun (?:anun|rezult)|nicio potrivire|no results|couldn.t find|0 (?:anunțuri|rezultate)/i.test(body);
      const facebookLogin = source === "facebook" && !offers.length && await page.locator('input[name="pass"]').first().isVisible();
      const unreadableFacebookCards = source === "facebook" && cardsReady && !offers.length
        && !parseMarketplaceProducts($, source, "", page.url()).length;
      if (access) result = { ...result, access };
      else if (facebookLogin) result = { ...result, access: "login", coverage: "partial" };
      else if (unreadableFacebookCards) result = { ...result, access: "unreadable", coverage: "partial", note: "Facebook afișează anunțuri, dar datele lor nu au putut fi citite acum." };
      else if (offers.length || cardsReady || empty) {
        let cards = store.cards;
        if (source === "lajumate" && await page.locator(store.cards).count()) {
          await page.locator(store.cards).first().evaluate((link) => link.parentElement.setAttribute("data-search-results-grid", "true"));
          cards = '[data-search-results-grid] a[href^="/ad/"]';
        }
        const batch = await collectRenderedSearch({
          page, signal, cards,
          parse: async () => parseMarketplaceProducts(await parseWithCheerio(), source, query, page.url()),
          publish(offers, checkedPages) {
            result = { offers, checkedPages, coverage: "collecting", ...(note ? { note } : {}) };
            onProgress?.(result);
          },
          next: source === "facebook" ? undefined : async () => {
            if (source === "autovit") {
              const button = page.locator('button[aria-label="Go to next Page"]');
              return await button.count() && await button.isEnabled() ? button : null;
            }
            const $ = await parseWithCheerio();
            const links = $('a[rel="next"],a[data-testid="pagination-forward"],a[aria-label*="pagina următoare"],a[aria-label*="Next"],li[title="Next Page"] a');
            const href = links.first().attr("href");
            if (href) return href;
            const button = page.getByRole("button", { name: /^(?:Încarcă (?:mai multe|pagina următoare)|Următoarea pagină|Pagina următoare)$/i }).filter({ visible: true }).first();
            return await button.count() && await button.isEnabled() ? button : null;
          },
        });
        result = { offers: batch.offers, checkedPages: batch.checkedPages, coverage: source === "facebook" ? "partial" : batch.exhausted ? "complete" : "partial", ...(batch.access ? { access: batch.access } : {}), ...(note ? { note } : {}) };
      }

    },
    failedRequestHandler({ request, page }, error) {
      const access = clothingAccessState(page?.url() ?? request.loadedUrl ?? request.url)
        ?? (/403|401|429/.test(error.message) ? "blocked" : "unreadable");
      result = { ...result, access, coverage: "partial" };
    },
  }, new Configuration({ persistStorage: false }));
  const stop = () => crawler.stop("Search cancelled");
  signal.addEventListener("abort", stop, { once: true });
  try { signal.throwIfAborted(); await crawler.run([searchUrl]); return result; }
  finally { signal.removeEventListener("abort", stop); await browserPool.destroy(); }
}

export async function searchMarketplace(source, query, searchUrl, signal, onProgress) {
  const job = (queues.get(source) ?? Promise.resolve()).then(() => {
    signal.throwIfAborted();
    return collect(source, query, searchUrl, signal, onProgress);
  });
  queues.set(source, job.then(() => undefined, () => undefined));
  return job;
}
