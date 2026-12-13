import { createHash } from "node:crypto";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler } from "@crawlee/playwright";
import { clothingAccessState } from "./clothing-access.mjs";

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function publicUrl(value, base) {
  try {
    const url = new URL(text(value), base);
    return value && url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function schemaTypes(value) {
  return Array.isArray(value) ? value : [value];
}

export function parseClothingProducts($, source, shopName, searchUrl) {
  const productOrigin = new URL(searchUrl).origin;
  const offers = new Map();

  function readSchema(node) {
    if (Array.isArray(node)) {
      node.forEach(readSchema);
      return;
    }
    if (!node || typeof node !== "object") return;

    if (schemaTypes(node["@type"]).includes("Product")) {
      const url = publicUrl(node.url || node["@id"], searchUrl);
      const name = text(node.name);
      if (!name || !url || url.origin !== productOrigin || url.href === searchUrl) return;

      const prices = (Array.isArray(node.offers) ? node.offers : [node.offers]).flatMap((offer) => {
        if (offer?.priceCurrency !== "RON") return [];
        const price = Number(String(offer.price ?? offer.lowPrice ?? "").replace(",", "."));
        return Number.isFinite(price) && price > 0 ? [price] : [];
      });
      if (!prices.length) return;

      const photo = Array.isArray(node.image) ? node.image[0] : node.image;
      const image = publicUrl(typeof photo === "string" ? photo : photo?.contentUrl ?? photo?.url, searchUrl);
      const priceBani = Math.round(Math.min(...prices) * 100);
      offers.set(url.href, {
        id: createHash("sha256").update(url.href).digest("hex").slice(0, 24),
        source,
        restaurant: shopName,
        name,
        category: text(node.category),
        priceBani,
        url: url.href,
        image: image?.href ?? null,
      });
    }

    readSchema(node["@graph"]);
    readSchema(node.itemListElement);
    readSchema(node.item);
    readSchema(node.mainEntity);
  }

  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      readSchema(JSON.parse($(element).text()));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  });
  return [...offers.values()];
}

export async function searchPublicClothing(source, shopName, searchUrl, signal) {
  let result = { offers: [], checkedPages: 0, access: /** @type {const} */ ("unreadable") };
  if (signal.aborted) return result;

  const crawler = new PlaywrightCrawler({
    maxConcurrency: 1,
    maxRequestsPerCrawl: 1,
    maxRequestRetries: 0,
    navigationTimeoutSecs: 10,
    requestHandlerTimeoutSecs: 6,
    respectRobotsTxtFile: true,
    retryOnBlocked: false,
    launchContext: { launchOptions: { headless: true } },
    preNavigationHooks: [async ({ page }) => {
      signal.throwIfAborted();
      const close = () => { void page.close().catch(() => undefined); };
      signal.addEventListener("abort", close, { once: true });
      page.once("close", () => signal.removeEventListener("abort", close));
      await page.route("**/*", (route) =>
        ["image", "font", "media"].includes(route.request().resourceType())
          ? route.fulfill({ status: 204 })
          : route.continue());
    }],
    async requestHandler({ page, parseWithCheerio, response }) {
      // Some shops redirect to an access page after their initial JavaScript executes.
      await page.waitForFunction(() => /\/login|\/risk\/challenge/.test(location.href) ||
        Array.from(document.querySelectorAll('script[type="application/ld+json"]'))
          .some((node) => /"(Product|ItemList)"/.test(node.textContent || "")), undefined, { timeout: 3_800 }).catch(() => undefined);

      const access = clothingAccessState(page.url(), response?.status(), await page.content());
      if (access) {
        result = { offers: [], checkedPages: 0, access };
        return;
      }

      const $ = await parseWithCheerio();
      const offers = parseClothingProducts($, source, shopName, searchUrl);
      if (offers.length) {
        result = { offers, checkedPages: 1 };
      } else if (/nicio potrivire|niciun produs găsit|no results found/i.test($("main h1, main h2, [role=status]").text())) {
        result = { offers: [], checkedPages: 1 };
      }
    },
    failedRequestHandler({ request, page }, error) {
      const access = clothingAccessState(page?.url() || request.loadedUrl || request.url)
        || (/403|401|429|access denied|blocked|robots/i.test(error.message) ? "blocked" : "unreadable");
      result = { offers: [], checkedPages: 0, access };
    },
  }, new Configuration({ persistStorage: false }));

  const stop = () => crawler.stop("Căutarea s-a oprit.");
  signal.addEventListener("abort", stop, { once: true });
  try {
    await crawler.run([searchUrl]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
  return result;
}
