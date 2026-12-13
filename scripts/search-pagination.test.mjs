import assert from "node:assert/strict";
import test from "node:test";
import { load } from "cheerio";
import { collectRenderedSearch } from "./search-pagination.mjs";
import { parseFashionProducts } from "./live-fashion-search.mjs";

function fakePage() {
  let pageNumber = 1;
  const page = {
    url: () => `https://example.com/search?page=${pageNumber}`,
    locator: () => ({ count: async () => 2, nth: () => ({ scrollIntoViewIfNeeded: async () => {} }), last: () => ({ scrollIntoViewIfNeeded: async () => {} }) }),
    waitForTimeout: async () => {}, mouse: { wheel: async () => {} },
    goto: async (url) => { pageNumber = Number(new URL(url).searchParams.get("page")); },
    content: async () => "<html></html>",
  };
  return { page, number: () => pageNumber };
}

test("pagination retains previous pages and deduplicates overlapping products", async () => {
  const { page, number } = fakePage();
  const updates = [];
  const result = await collectRenderedSearch({ page, signal: new AbortController().signal, cards: "article", expected: 3,
    parse: async () => number() === 1 ? [{ id: "a", image: null }, { id: "b", image: "b.jpg" }] : [{ id: "b", image: null }, { id: "c", image: "c.jpg" }],
    publish: (offers) => updates.push(offers.length), next: async () => number() === 1 ? "?page=2" : null,
  });
  assert.equal(result.offers.length, 3);
  assert.equal(result.checkedPages, 2);
  assert.equal(result.offers.find((offer) => offer.id === "b").image, "b.jpg");
  assert.equal(result.exhausted, true);
  assert.ok(updates.includes(2));
});

test("repeated pagination never reports full coverage for a missing advertised total", async () => {
  const { page } = fakePage();
  const result = await collectRenderedSearch({ page, signal: new AbortController().signal, cards: "article", expected: 5,
    parse: async () => [{ id: "a", image: null }], publish() {}, next: async () => "?page=2",
  });
  assert.equal(result.offers.length, 1);
  assert.equal(result.exhausted, false);
});

test("Massimo keeps separately counted colour variants with the same product path", () => {
  const card = (variant, price) => `<product-card><a href="/ro/camasa-l05198598?pelement=${variant}"><img src="https://static.massimodutti.net/photo-${variant}.jpg"></a><div class="product-title">Camasa din poplin</div><formatted-price-detail><span aria-label="Preț: ${price} LEI">${price} LEI</span></formatted-price-detail></product-card>`;
  const $ = load(`<products-grid-search>${card(101, 300)}${card(102, 380)}</products-grid-search>`);
  const offers = parseFashionProducts($, "massimodutti", "https://www.massimodutti.com/ro/search");
  assert.equal(offers.length, 2);
  assert.notEqual(offers[0].id, offers[1].id);
  assert.deepEqual(offers.map((offer) => offer.priceBani), [30000, 38000]);
  assert.ok(offers[0].url.includes("pelement=101"));
});

test("Massimo discounted products use the reduced price and remain in the results", () => {
  const $ = load(`<products-grid-search><product-card><a href="/ro/camasa-l05198598?pelement=103"></a><div class="product-title">Camasa redusa</div><formatted-price-detail><span aria-label="Preț inițial: 500 LEI">500 LEI</span></formatted-price-detail><formatted-price-detail><span aria-label="Preț redus: 300 LEI">300 LEI</span></formatted-price-detail></product-card></products-grid-search>`);
  const offers = parseFashionProducts($, "massimodutti", "https://www.massimodutti.com/ro/search");
  assert.equal(offers.length, 1);
  assert.equal(offers[0].priceBani, 30000);
});

test("Zara counts the active search grid separately from previews of other sections", async () => {
  const { parseClothingCards } = await import("./clothing-categories.mjs");
  const card = (id,name) => `<li class="product-grid-product"><a href="/ro/ro/sacou-p${id}.html"><span class="product-grid-product-info__name">${name}</span></a><span>199,90 LEI</span></li>`;
  const $ = load(`<div class="search-products-view__search-results">${card(123,"Sacou femei")}</div><aside>${card(456,"Sacou bărbați")}</aside>`);
  const offers = parseClothingCards($,"zara","https://www.zara.com/ro/ro/search?searchTerm=sacou",".search-products-view__search-results");
  assert.equal(offers.length,1);
  assert.equal(offers[0].name,"Sacou femei");
  assert.equal(offers[0].priceBani,19990);
});
