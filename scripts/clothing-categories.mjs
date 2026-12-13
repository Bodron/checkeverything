export const clothingCategories = {
  zara: {
    name: "Zara",
    origin: "https://www.zara.com",
    productPath: /-p\d+\.html$/,
    pages: {
      polo: "/ro/ro/barbat-polos-l733.html",
      jeans: "/ro/ro/femei-jeans-baggy-l2083.html",
    },
  },
  temu: {
    name: "Temu",
    origin: "https://www.temu.com",
    productPath: /-g-\d+\.html$/,
    pages: {
      polo: "/ro/mens--o3-1843.html",
      jeans: "/ro/curve-denim-o3-1398.html",
    },
  },
  shein: {
    name: "SHEIN",
    origin: "https://ro.shein.com",
    productPath: /-p-\d+\.html$/,
    pages: {
      polo: "/category/Polo-Shirts-sc-008176050.html",
      jeans: "/Women-Jeans-c-1934.html",
    },
  },
};

function priceInBani(value) {
  const amount = value.trim().match(/^(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,(\d{2}))?\s*(?:lei|ron)$/i);
  if (!amount) return null;
  const price = Number(amount[1].replace(/[.\s]/g, "")) * 100 + Number(amount[2] ?? 0);
  return Number.isSafeInteger(price) && price > 0 ? price : null;
}

export function parseClothingCards($, source, pageUrl, scope) {
  const { origin, productPath } = clothingCategories[source];
  const offers = new Map();
  const productImages = new Map();
  const anchors = scope ? $(scope).find("a[href]") : $("a[href]");
  if (source === "zara") {
    anchors.each((_, element) => {
      const link = $(element);
      const href = link.attr("href");
      const src = link.find('img[src*="/assets/public/"]').first().attr("src");
      if (!src || !URL.canParse(href, pageUrl)) return;
      const url = new URL(href, pageUrl);
      if (url.origin === origin && productPath.test(url.pathname) && !productImages.has(url.href)) {
        productImages.set(url.href, src);
      }
    });
  }
  anchors.each((_, entry) => {
    const link = $(entry);
    const href = link.attr("href");
    if (!URL.canParse(href, pageUrl)) return;
    const url = new URL(href, pageUrl);
    if (url.origin !== origin || !productPath.test(url.pathname)) return;
    const image = link.find("img").first();
    const name = link.text().trim() || (image.attr("alt") ?? "")
      .replace(/^(?:poza articolului|imaginea produsului\s*-?)\s*/i, "").trim();
    if (!name || /^de la Zara$/i.test(name)) return;

    // Keep the price within the smallest ancestor containing this product.
    for (let card = link; card.length && !card.is("main, body, html"); card = card.parent()) {
      const otherProduct = card.find("a[href]").toArray().some((anchor) => {
        const href = $(anchor).attr("href");
        if (!URL.canParse(href, pageUrl)) return false;
        const other = new URL(href, pageUrl);
        return other.origin === origin && productPath.test(other.pathname) && other.pathname !== url.pathname;
      });
      if (otherProduct) break;
      const prices = new Set(card.find("*").toArray().flatMap((node) => {
        const price = $(node);
        if (price.children().length || price.closest("del, s, strike, [hidden], [class*='old-price'], [class*='original-price']").length) return [];
        return priceInBani(price.text()) ?? [];
      }));
      if (prices.size > 1) break;
      if (prices.size === 1) {
        const imageUrl = productImages.get(url.href) ?? card.find("img").first().attr("src");
        const title = source === "zara" ? card.find(".product-grid-product-info__name").first().text().trim() : "";
        if (!offers.has(url.href)) {
          offers.set(url.href, { name: title || name, url: url.href, priceBani: [...prices][0], image: imageUrl ?? null });
        }
        break;
      }
    }
  });
  return [...offers.values()];
}

export async function loadZaraImages(page, signal, deadline = Infinity) {
  const links = await page.locator(".product-grid-product__figure a[href]").all();
  for (const link of links) {
    signal?.throwIfAborted();
    if (Date.now() >= deadline) break;
    await link.scrollIntoViewIfNeeded({ timeout: 2_000 });
    await link.locator('img[src*="/assets/public/"]').first()
      .waitFor({ state: "attached", timeout: 1_500 }).catch(() => undefined);
  }
}
