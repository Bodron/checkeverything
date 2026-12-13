import { CheerioCrawler } from "@crawlee/cheerio";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler } from "@crawlee/playwright";
import { skipUnusedBrowserAssets } from "./browser-navigation.mjs";
import { directories, discoverMenuUrls } from "./menu-directories.mjs";
import { parseGlovo, parseIasi, parseWolt, parseWoltProductGrid, parseWoltSearch, woltSections } from "./menu-parsers.mjs";

const httpOptions = {
  maxConcurrency: 3,
  maxRequestRetries: 0,
  navigationTimeoutSecs: 10,
  respectRobotsTxtFile: true,
  retryOnBlocked: false,
};
const configuration = () => new Configuration({ persistStorage: false });
const glovoMarketUrl = "https://glovoapp.com/ro/ro/iasi/categories/supermarket_4";
const iasiMarketUrl = "https://iasi-delivery.ro/marketplace";

function liveBrowserOptions(signal) {
  return {
    ...httpOptions,
    maxConcurrency: 2,
    navigationTimeoutSecs: 12,
    requestHandlerTimeoutSecs: 14,
    launchContext: { launchOptions: { headless: true, args: ["--disable-quic"] } },
    preNavigationHooks: [async (context) => {
      signal.throwIfAborted();
      const { page } = context;
      const close = () => { void page.close().catch(() => undefined); };
      signal.addEventListener("abort", close, { once: true });
      page.once("close", () => signal.removeEventListener("abort", close));
      await skipUnusedBrowserAssets(context);
    }],
  };
}

async function runCrawler(crawler, urls, signal) {
  if (!urls.length || signal.aborted) return;
  const stop = () => crawler.stop("Căutarea live s-a oprit.");
  signal.addEventListener("abort", stop, { once: true });
  try {
    await crawler.run(urls);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function normalize(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/shawarma|shaworma|shaurma|shaourma|saorma/g, "shaorma")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function score(text, words) {
  const tokens = normalize(text).split(" ");
  return words.reduce((total, word) => total + (tokens.some((token) =>
    token.includes(word) || (token.length > 3 && word.includes(token))) ? 1 : 0), 0);
}

function publicCategories($, source, words, directoryUrl) {
  const base = new URL(directoryUrl);
  const links = new Map();
  $("a[href]").each((_, element) => {
    const link = $(element);
    const href = link.attr("href");
    if (!href || !href.includes("/categor")) return;
    try {
      const url = new URL(href, base);
      if (url.origin !== base.origin || url.pathname === base.pathname && url.search === base.search) return;
      const isFoodCategory = source === "glovo"
        ? url.pathname === base.pathname && url.searchParams.has("type")
        : /^\/ro\/rou\/iasi\/category\/[^/]+\/?$/.test(url.pathname);
      if (!isFoodCategory) return;
      const relevance = score(link.attr("aria-label") || link.text(), words);
      if (relevance) links.set(url.href, relevance);
    } catch {
      // Ignore malformed navigation links.
    }
  });
  return [...links].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([url]) => url);
}

function iasiProducts($, words) {
  const base = new URL(directories.iasi.url);
  const rankings = new Map();
  $("loc").each((_, element) => {
    try {
      const url = new URL($(element).text().trim());
      if (url.origin !== base.origin) return;
      const [, root, venue, category, product] = url.pathname.split("/");
      if (root !== "restaurants" || !product) return;
      const relevance = score(`${decodeURIComponent(venue)} ${decodeURIComponent(category)} ${decodeURIComponent(product)}`, words);
      if (relevance !== words.length) return;
      const menu = `${base.origin}/restaurants/${venue}`;
      rankings.set(menu, (rankings.get(menu) ?? 0) + 1);
    } catch {
      // Ignore malformed sitemap entries.
    }
  });
  return rankings;
}

async function discover(source, words, signal) {
  const menus = new Map();
  const base = directories[source].url;
  const seeds = source === "glovo" ? [base, glovoMarketUrl] : [base];
  let directoryRead = false;
  const markets = new Map();
  const crawler = new CheerioCrawler({
    ...httpOptions,
    maxRequestsPerCrawl: seeds.length * 3,
    async requestHandler({ request, $ }) {
      const isDirectory = seeds.includes(request.url);
      if (isDirectory) directoryRead = true;
      const categoryBonus = isDirectory ? 0 : 14;
      const marketCategory = source === "glovo" && new URL(request.url).pathname === new URL(glovoMarketUrl).pathname;
      const group = marketCategory ? markets : menus;
      const exactProducts = source === "iasi" ? iasiProducts($, words) : new Map();
      for (const url of new Set([...discoverMenuUrls($, source), ...exactProducts.keys()])) {
        const name = decodeURIComponent(new URL(url).pathname.split("/").at(-1));
        const rank = categoryBonus + 30 * score(name, words) + Math.min(exactProducts.get(url) ?? 0, 20);
        group.set(url, Math.max(group.get(url) ?? 0, rank));
      }
      if (!signal.aborted && isDirectory && source !== "iasi") {
        await crawler.addRequests(publicCategories($, source, words, request.url));
      }
    },
  }, configuration());
  await runCrawler(crawler, seeds, signal);
  signal.throwIfAborted();
  if (!directoryRead) throw new Error("Directorul public nu a răspuns.");
  const ranked = (group) => [...group].sort((a, b) => b[1] - a[1]).map(([url]) => url);
  if (source !== "glovo") return ranked(menus).slice(0, source === "iasi" ? 5 : 12);
  return [...new Set([...ranked(markets).slice(0, 6), ...ranked(menus)])].slice(0, 12);
}

function matchesOffer(offer, words) {
  const name = normalize(offer.name);
  const query = words.join(" ");
  const restaurant = normalize(offer.restaurant);
  if (restaurant === query || (words.length > 1 && restaurant.includes(query))) return true;

  const accessory = /^(extra|sos|dip|topping|tacamuri)\b/.exec(name);
  if (accessory && !words.some((word) => word.startsWith(accessory[1]))) return false;
  if (score(name, words) === words.length) return true;

  const unrelated = /\b(snacks|extra|toppings|adaosuri|sosuri|bauturi|garnituri)\b/;
  if (unrelated.test(normalize(offer.category)) || /^(salata coleslaw|hot dog)\b/.test(name)) return false;
  return score(`${offer.name} ${offer.category}`, words) === words.length;
}

async function searchWoltProducts(query, signal) {
  const url = new URL("https://wolt.com/ro/rou/iasi/search");
  url.searchParams.set("q", query);
  url.searchParams.set("target", "items");
  let offers = [];
  const crawler = new PlaywrightCrawler({
    ...liveBrowserOptions(signal),
    async requestHandler({ page, parseWithCheerio }) {
      const cards = page.locator('[data-test-id="DetailedItemResultCardRoot"]');
      const empty = page.getByText(/nu (am găsit|s-au găsit) rezultate|no results found/i);
      await cards.or(empty).first().waitFor({ state: "attached", timeout: 8_500 });
      offers = parseWoltSearch(await parseWithCheerio(), url.href);
    },
  }, configuration());
  await runCrawler(crawler, [url.href], signal);
  return offers;
}

function iasiMarketLinks($, words) {
  const links = new Map();
  $('a[href^="/marketplace/"]').each((_, element) => {
    const link = $(element);
    const url = new URL(link.attr("href"), iasiMarketUrl);
    if (url.origin !== new URL(iasiMarketUrl).origin || !/^\/marketplace\/[^/]+\/?$/.test(url.pathname)) return;
    links.set(url.href, score(`${url.pathname} ${link.text()}`, words));
  });
  return [...links].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([url]) => url);
}

export async function searchPublicFood(source, query, signal = AbortSignal.timeout(18_000)) {
  const words = [...new Set(normalize(query).split(" ").filter(Boolean))].slice(0, 10);
  if (!words.length) return { offers: [], checkedPages: 0 };
  if (source === "wolt") {
    const results = await searchWoltProducts(query, signal);
    if (results.length) return { offers: results, checkedPages: 1 };
  }
  const urls = await discover(source, words, signal);
  const offers = new Map();
  const checkedPages = new Set();
  function add(url, products) {
    if (!products.length) return;
    checkedPages.add(url);
    for (const offer of products) {
      if (matchesOffer(offer, words)) offers.set(offer.id, offer);
    }
  }

  if (source === "iasi") {
    const crawler = new PlaywrightCrawler({
      ...liveBrowserOptions(signal),
      maxConcurrency: 3,
      async requestHandler({ request, page, parseWithCheerio }) {
        if (request.url === iasiMarketUrl) {
          await page.locator('a[href^="/marketplace/"]').first().waitFor({ state: "attached", timeout: 6_000 });
          if (signal.aborted) return;
          const stores = iasiMarketLinks(await parseWithCheerio(), words);
          checkedPages.add(request.url);
          await crawler.addRequests(stores);
          return;
        }
        await page.locator("app-root .prod-price").first().waitFor({ state: "attached", timeout: 10_000 });
        const $ = await parseWithCheerio();
        const menu = { source, url: request.url, restaurant: $("h1").first().text().trim() };
        add(request.url, parseIasi($, menu));
      },
    }, configuration());
    await runCrawler(crawler, [iasiMarketUrl, ...urls], signal);
  } else {
    const crawler = new CheerioCrawler({
      ...httpOptions,
      maxRequestsPerCrawl: 20,
      async requestHandler({ request, $ }) {
        if (request.userData.category) {
          const menu = request.userData;
          add(request.url, parseWoltProductGrid($, menu, menu.category));
          return;
        }

        const menu = { source, url: request.url, restaurant: $(source === "wolt" ? "h1" : "h1,h2").first().text().trim() };
        if (source === "glovo") {
          add(menu.url, parseGlovo($, menu));
          return;
        }
        const horizontal = parseWolt($, menu);
        add(menu.url, horizontal.length ? horizontal : parseWoltProductGrid($, menu, ""));
        if (!signal.aborted && !horizontal.length) {
          const categories = woltSections($, menu.url)
            .sort((a, b) => score(b[1], words) - score(a[1], words)).slice(0, 4);
          await crawler.addRequests(categories.map(([url, category]) => ({
            url,
            userData: { ...menu, category },
          })));
        }
      },
    }, configuration());
    const pages = source === "glovo" ? urls.map((url) => {
      const search = new URL(url);
      search.searchParams.set("search", query);
      return search.href;
    }) : urls;
    await runCrawler(crawler, pages, signal);
  }

  if (urls.length && !checkedPages.size) throw new Error("Nu au răspuns pagini publice cu prețuri.");
  return {
    offers: [...offers.values()].sort((a, b) => a.priceBani - b.priceBani),
    checkedPages: checkedPages.size,
  };
}
