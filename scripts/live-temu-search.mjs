import { createHash } from "node:crypto";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler } from "@crawlee/playwright";

const currencies = new Set(["USD", "GBP", "EUR", "RON", "CAD", "AUD"]);
let session;
let queue = Promise.resolve();

export function parseTemuStore(store) {
  const offers = new Map();
  for (const entry of Array.isArray(store?.goodsList) ? store.goodsList : []) {
    const card = entry?.data ?? entry;
    const goodsId = String(card?.goodsId ?? card?.goods_id ?? "");
    const name = card?.title;
    const price = card?.priceInfo ?? card?.price_info;
    const currency = price?.currency ?? store.localInfo?.currency;
    const amount = price?.price;
    if (!/^\d{12,20}$/.test(goodsId) || typeof name !== "string" || !name.trim()
      || !currencies.has(currency) || !Number.isSafeInteger(amount) || amount <= 0) continue;

    const url = new URL("/goods.html", "https://www.temu.com");
    url.searchParams.set("goods_id", goodsId);
    const imageValue = card.image?.url ?? card.thumbUrl ?? card.thumb_url;
    const image = typeof imageValue === "string" && URL.canParse(imageValue, url)
      ? new URL(imageValue, url) : null;
    offers.set(goodsId, {
      id: createHash("sha256").update(`temu:${goodsId}:${currency}`).digest("hex").slice(0, 24),
      source: "temu",
      restaurant: "Temu",
      name: name.trim(),
      category: "",
      priceBani: amount,
      currency,
      url: url.href,
      image: image?.protocol === "https:" ? image.href : null,
      updatedAt: new Date().toISOString(),
    });
  }
  return [...offers.values()];
}

function accessState(url, status) {
  const path = new URL(url || "/", "https://www.temu.com").pathname;
  if (/verification|challenge|captcha|bgn_no_access/.test(path)) return "verification";
  if (/\/login(?:\.html|\/|$)/.test(path)) return "login";
  if ([401, 403, 429].includes(status)) return "blocked";
}

async function collect(query, signal) {
  const market = process.env.TEMU_MARKET || "auto";
  if (!/^(?:auto|[a-z]{2})$/.test(market)) throw new Error("TEMU_MARKET trebuie să fie auto sau un cod de țară cu două litere.");
  const prefix = market === "auto" || market === "us" ? "/" : `/${market}/`;
  const home = new URL(prefix, "https://www.temu.com");
  const search = new URL("search_result.html", home);
  search.searchParams.set("search_key", query);
  let result = { offers: [], checkedPages: 0, access: "unreadable" };
  const crawler = new PlaywrightCrawler({
    maxConcurrency: 1,
    maxRequestsPerCrawl: 1,
    maxRequestRetries: 0,
    navigationTimeoutSecs: 15,
    requestHandlerTimeoutSecs: 15,
    respectRobotsTxtFile: true,
    retryOnBlocked: false,
    launchContext: {
      useIncognitoPages: true,
      launchOptions: { headless: process.env.TEMU_HEADED === "0", timeout: 15_000, args: ["--disable-gpu", "--disable-quic"] },
    },
    preNavigationHooks: [async ({ page }) => {
      signal.throwIfAborted();
      if (session) {
        await page.context().addCookies(session.cookies ?? []);
        await page.addInitScript((origins) => {
          const saved = origins.find((entry) => entry.origin === location.origin);
          for (const { name, value } of saved?.localStorage ?? []) localStorage.setItem(name, value);
        }, session.origins ?? []);
      }
      const close = () => { void page.close().catch(() => undefined); };
      signal.addEventListener("abort", close, { once: true });
      page.once("close", () => signal.removeEventListener("abort", close));
    }],
    async requestHandler({ page, response }) {
      await page.waitForFunction(() => window.rawData?.store || /login|verification|challenge|captcha/.test(location.href),
        undefined, { timeout: 5_000 }).catch(() => undefined);
      const access = accessState(page.url(), response?.status());
      if (access) {
        result = { offers: [], checkedPages: 0, access };
        return;
      }
      const store = await page.evaluate(() => window.rawData?.store ?? null);
      const code = store?.error?.errorCode;
      if ([40001, 40002, 40003, 54001].includes(code)) {
        result = { offers: [], checkedPages: 0, access: code === 40002 ? "login" : "verification" };
        return;
      }
      const offers = parseTemuStore(store);
      if (offers.length || store?.hasSearchResults === false && store?.contactInfo) {
        session = await page.context().storageState();
        result = { offers, checkedPages: 1 };
      }
    },
    failedRequestHandler({ page }, error) {
      if (result.access !== "unreadable") return;
      result.access = accessState(page?.url() ?? "") ?? (/403|401|429|robots/i.test(error.message) ? "blocked" : "unreadable");
    },
  }, new Configuration({ persistStorage: false }));
  const stop = () => crawler.stop("Temu search cancelled");
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    await crawler.run([search.href]);
    return result;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export async function searchTemu(query, signal) {
  const job = queue.then(async () => {
    signal.throwIfAborted();
    return collect(query, signal);
  });
  queue = job.then(() => undefined, () => undefined);
  return job;
}
