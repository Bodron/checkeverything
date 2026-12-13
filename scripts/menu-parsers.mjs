import { createHash } from "node:crypto";

const clean = (text) => text.replace(/\s+/gu, " ").trim();

function readPrice(text) {
  const match = clean(text).match(/(?:\bRON\s*(\d+(?:[.,]\d{2})?)|(\d+(?:[.,]\d{2})?)\s*(?:RON\b|lei\b))/iu);
  return match ? Math.round(Number((match[1] ?? match[2]).replace(",", ".")) * 100) : null;
}

function safeImage(raw, base) {
  if (!raw) return null;
  try {
    const url = new URL(raw, base);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function collect($, menu, selector, mapRow) {
  const offers = new Map();
  $(selector).each((_, element) => {
    const row = mapRow($(element));
    const name = clean(row.name);
    const priceBani = readPrice(row.price);
    if (!name || !priceBani) return;
    const restaurant = row.restaurant || menu.restaurant;
    const id = createHash("sha256")
      .update([menu.source, menu.url, row.key || name.toLocaleLowerCase("ro")].join("\n"))
      .digest("hex").slice(0, 24);

    offers.set(id, {
      id,
      source: menu.source,
      restaurant,
      name,
      priceBani,
      category: clean(row.category),
      image: safeImage(row.image, menu.url),
      url: menu.url,
    });
  });
  return [...offers.values()];
}

export function parseWolt($, menu) {
  return collect($, menu, '[id^="item-card-content-"]', (row) => ({
    key: row.attr("id"),
    name: row.find('[data-test-id="horizontal-item-card-header"]').text(),
    price: row.find('[data-test-id="horizontal-item-card-price"]').first().text(),
    category: row.closest('[data-test-id="MenuSection"]').find("h2").first().text(),
    image: row.find('img[data-test-id="horizontal-item-card-image"], img').first().attr("src"),
  }));
}

export function parseWoltSearch($, url) {
  return collect($, { source: "wolt", url, restaurant: "Wolt" }, '[data-test-id="DetailedItemResultCardRoot"]', (row) => {
    const name = row.find('[data-test-id="DetailedItemResultCardItemName"]').text();
    const restaurant = row.find("span").filter((_, element) => clean($(element).text()) === "Locație:")
      .first().next("span").text();
    return {
      key: [restaurant, name].map(clean).join("\n"),
      restaurant: clean(restaurant),
      name,
      price: row.find('[translate="no"]').first().text(),
      category: "",
      image: row.find("img").first().attr("src"),
    };
  });
}

export function parseWoltProductGrid($, menu, category) {
  return collect($, menu, '[data-test-id="ItemCard"]', (row) => ({
    key: row.find('a[href*="-itemid-"]').first().attr("href")?.split("-itemid-").at(-1),
    name: row.find('[data-test-id="ImageCentricProductCard.Title"]').text(),
    price: row.find('[data-test-id="ImageCentricProductCardPrice"]').first().text(),
    category,
    image: row.find("img").first().attr("src"),
  }));
}

export function woltSections($, menuUrl) {
  const menu = new URL(menuUrl);
  const links = new Map();
  $('[data-test-id="category-card.header"]').each((_, node) => {
    const heading = $(node);
    const href = heading.closest("a").attr("href");
    if (!href) return;
    const url = new URL(href, menu);
    if (url.origin === menu.origin && url.pathname.startsWith(`${menu.pathname}/items/`)) {
      links.set(`${url.origin}${url.pathname}`, heading.text().trim());
    }
  });
  return [...links];
}

export function parseGlovo($, menu) {
  return collect($, menu, '[data-testid="product-row"]', (row) => ({
    name: row.find('[class*="ItemRow_titleContainer__"]').text(),
    price: row.find('[class*="ItemRow_priceContainer__"] span').first().text(),
    category: row.closest('[class*="List_list__"]').find("h2,h3").first().text(),
    image: row.find("img").first().attr("src"),
  }));
}

export function parseIasi($, menu) {
  return collect($, menu, "hrc-dynamic-product-card", (row) => {
    const image = row.find("img.product-image").first().attr("src");
    return {
      name: row.find(".name-description h6").first().text(),
      price: row.find(".prod-price").first().text(),
      category: (row.parent("a").attr("id") ?? "").replace(/-\d+$/, "").replaceAll("-", " "),
      image: image?.includes("/website_placeholder_photo/") ? undefined : image,
    };
  });
}
