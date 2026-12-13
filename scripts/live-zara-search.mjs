import { collectRenderedSearch } from "./search-pagination.mjs";
import { createHash } from "node:crypto";
import { Configuration } from "@crawlee/core";
import { PlaywrightCrawler } from "@crawlee/playwright";
import { clothingAccessState } from "./clothing-access.mjs";
import { parseClothingCards } from "./clothing-categories.mjs";

let queue = Promise.resolve();

async function collect(query, signal, onProgress) {
  const allOffers = new Map();
  let result = { offers: [], checkedPages: 0, access: /** @type {const} */ ("unreadable") };
  const search = new URL("https://www.zara.com/ro/ro/search");
  search.searchParams.set("searchTerm", query);
  const crawler = new PlaywrightCrawler({
    maxConcurrency: 1,
    maxRequestsPerCrawl: 1,
    maxRequestRetries: 0,
    navigationTimeoutSecs: 15,
    requestHandlerTimeoutSecs: 900,
    respectRobotsTxtFile: true,
    retryOnBlocked: false,
    launchContext: {
      launchOptions: {
        headless: process.env.ZARA_HEADLESS === "1",
        timeout: 15_000,
        args: ["--disable-gpu", "--disable-quic"],
      },
    },
    preNavigationHooks: [async ({ page }) => {
      signal.throwIfAborted();
      const close = () => { void page.close().catch(() => undefined); };
      signal.addEventListener("abort", close, { once: true });
      page.once("close", () => signal.removeEventListener("abort", close));
    }],
    async requestHandler({ page, parseWithCheerio, response }) {
      // Consent can arrive after the grid and intercept section/scroll clicks.
      await page.locator("#onetrust-reject-all-handler").click({ timeout: 5000 }).catch(() => undefined);
      await page.waitForSelector(".product-grid-product-info__name", { timeout: 10_000 }).catch(() => undefined);
      signal.throwIfAborted();
      const access = clothingAccessState(page.url(), response?.status(), await page.content());
      if (access) {
        result = { ...result, access, coverage: "partial" };
        return;
      }

      const readProducts = async () => parseClothingCards(await parseWithCheerio(), "zara", page.url(), ".search-products-view__search-results").map((offer) => ({
        ...offer, id: createHash("sha256").update(offer.url).digest("hex").slice(0, 24),
        source: "zara", restaurant: "Zara", category: "", currency: "RON", updatedAt: new Date().toISOString(),
      }));
      // Publish the current grid before switching sections, so an unavailable tab cannot discard it.
      for (const offer of await readProducts()) allOffers.set(offer.id, offer);
      if (allOffers.size) {
        result = { offers: [...allOffers.values()], checkedPages: 1, coverage: "collecting" };
        onProgress?.(result);
      }
      const sectionButtons = page.locator('[data-qa-action="search-section-change"]');
      const sectionCount = await sectionButtons.count();
      let exhausted = true;
      let checkedPages = 0;
      const sections = [];
      const coverageDetails = () => ({ sections, ...(sections.some(item => item.totalAvailable !== undefined) ? { totalAvailable: sections.reduce((total,item) => total + (item.totalAvailable ?? item.collected),0) } : {}) });
      for (let section = 0; section < Math.max(sectionCount, 1); section++) {
        let sectionReady = true;
        if (sectionCount) {
          const button = sectionButtons.nth(section);
          if (await button.getAttribute("aria-current") !== "true") {
            await page.locator("#onetrust-reject-all-handler").click({ timeout: 1000 }).catch(() => undefined);
            const previousUrl = page.url();
            const previousProducts = (await page.locator(".search-products-view__search-results .product-grid-product-info__name").allTextContents()).slice(0,3).join("|");
            try {
              await button.click({ timeout: 5000 });
              await page.waitForFunction((previous) => location.href !== previous, previousUrl, { timeout: 5000 });
              await page.waitForFunction((previous) => {
                const names = Array.from(document.querySelectorAll(".search-products-view__search-results .product-grid-product-info__name")).slice(0,3).map(node => node.textContent).join("|");
                const text = document.querySelector("main")?.textContent ?? "";
                return (names && names !== previous) || /no results|nu am găsit|niciun rezultat|nu s-au găsit/i.test(text);
              }, previousProducts, { timeout: 6500 }).catch(() => { sectionReady = false; });
            } catch {
              signal.throwIfAborted();
              exhausted = false;
              continue;
            }
          }
        }
        const sectionName = sectionCount ? (await sectionButtons.nth(section).innerText()).trim() : "Rezultate";
        const announced = await page.locator('[role="log"][aria-live="polite"]').allTextContents();
        const totalMatch = [...announced.join(" ").matchAll(/(?:încărcate|loaded)\s+([\d.,]+)\s+(?:produse|products)/gi)].at(-1);
        const totalAvailable = totalMatch ? Number(totalMatch[1].replace(/[.,]/g,"")) : undefined;
        const sectionStatus = { name: sectionName, collected: 0, ...(totalAvailable !== undefined ? { totalAvailable } : {}) };
        sections.push(sectionStatus);
        if (totalAvailable === 0) { checkedPages++; continue; }
        exhausted &&= sectionReady;
        const batch = await collectRenderedSearch({
          page, signal, cards: ".search-products-view__search-results .product-grid-product", expected: totalAvailable,
          parse: readProducts,
          publish(offers) {
            for (const offer of offers) allOffers.set(offer.id, offer);
            sectionStatus.collected = offers.length;
            result = { offers: [...allOffers.values()], checkedPages: checkedPages + 1, coverage: "collecting", ...coverageDetails() };
            onProgress?.(result);
          },
        });
        checkedPages++;
        exhausted &&= batch.exhausted;
      }
      result = { offers: [...allOffers.values()], checkedPages, coverage: exhausted ? "complete" : "partial", ...coverageDetails(), ...(!allOffers.size ? { access: "unreadable" } : {}) };
    },
    failedRequestHandler({ request, page }, error) {
      const access = clothingAccessState(page?.url() ?? request.loadedUrl ?? request.url)
        ?? (/403|401|429|robots/i.test(error.message) ? "blocked" : "unreadable");
      result = { ...result, access, coverage: "partial" };
    },
  }, new Configuration({ persistStorage: false }));

  const stop = () => crawler.stop("Zara search cancelled");
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    await crawler.run([search.href]);
    return result;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export async function searchZara(query, signal, onProgress) {
  const job = queue.then(() => {
    signal.throwIfAborted();
    return collect(query, signal, onProgress);
  });
  queue = job.then(() => undefined, () => undefined);
  return job;
}
