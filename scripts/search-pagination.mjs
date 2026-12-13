import { clothingAccessState } from "./clothing-access.mjs";

// Walk the rendered list, retaining products even when a virtual grid removes old rows.
export async function collectRenderedSearch({ page, signal, cards, parse, publish, next, expected }) {
  const offers = new Map();
  const visited = new Set([page.url()]);
  let checkedPages = 1;
  let index = 0;
  let idle = 0;
  let previousSignature = "";
  let pageStartSignature = "";
  while (true) {
    signal.throwIfAborted();
    for (const offer of await parse()) {
      const previous = offers.get(offer.id);
      offers.set(offer.id, { ...offer, image: offer.image ?? previous?.image ?? null });
    }
    publish([...offers.values()], checkedPages);
    const count = await page.locator(cards).count();
    if (expected && offers.size >= expected) return { offers: [...offers.values()], checkedPages, exhausted: true };
    if (index < count) {
      await page.locator(cards).nth(index).scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => undefined);
      index += 2;
      await page.waitForTimeout(140);
      continue;
    }
    const signature = `${count}:${offers.size}:${page.url()}`;
    idle = signature === previousSignature ? idle + 1 : 0;
    previousSignature = signature;
    if (idle < 3) {
      if (count) await page.locator(cards).last().scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(900);
      continue;
    }
    const target = next ? await next() : null;
    if (target) {
      if (pageStartSignature === signature) return { offers: [...offers.values()], checkedPages, exhausted: false };
      pageStartSignature = signature;
      if (typeof target === "string") {
        const url = new URL(target, page.url());
        if (url.origin !== new URL(page.url()).origin || visited.has(url.href)) return { offers: [...offers.values()], checkedPages, exhausted: false };
        visited.add(url.href);
        const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 18000 });
        const access = clothingAccessState(page.url(), response?.status(), await page.content());
        if (access) return { offers: [...offers.values()], checkedPages, exhausted: false, access };
      } else {
        await target.click({ timeout: 3000 });
      }
      checkedPages++;
      await page.waitForTimeout(1000);
      index = 0;
      idle = 0;
      previousSignature = "";
      continue;
    }
    return { offers: [...offers.values()], checkedPages, exhausted: !expected || offers.size >= expected };
  }
}
