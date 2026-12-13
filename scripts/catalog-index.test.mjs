import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCatalogIndex, decodeCatalogCursor } from "../lib/catalog-index.ts";

const item = (id, source, name, priceBani, currency = "RON") =>
  ({ id, source, name, priceBani, currency, restaurant: source, category: "Meniuri", url: "https://example.test/" + id, image: null });

test("caută toate cuvintele, inclusiv cu diacritice și aliasuri, în sursele selectate", () => {
  const index = buildCatalogIndex([
    { source: "wolt", updatedAt: null, offers: [item("1", "wolt", "Șaorma mare", 100), item("2", "wolt", "Burger mare", 200)] },
    { source: "glovo", updatedAt: null, offers: [item("3", "glovo", "Shaorma mare", 150)] },
  ]);
  assert.deepEqual(index.search("SHAWARMA MARE", ["wolt", "glovo", "iasi"], "all", "asc", null).offers.map(offer => offer.id), ["1", "3"]);
  const filtered = index.search("saorma", ["wolt", "glovo", "iasi"], "glovo", "desc", null);
  assert.deepEqual(filtered.offers.map(offer => offer.id), ["3"]);
  assert.deepEqual(filtered.sources.map(entry => entry.count), [2, 1, 0]);
  assert.deepEqual(index.search("!!!", ["wolt"], "all", "asc", null).offers, []);
});

test("pagina următoare păstrează ordinea pentru același preț și pentru monede diferite", () => {
  const stock = source => Array.from({ length: 22 }, (_, i) => item(String(i).padStart(2, "0"), source, "Laptop performant", 300 + Math.floor(i / 2), i % 2 ? "RON" : "EUR"));
  const catalog = buildCatalogIndex(["emag", "altex"].map(source => ({ source, updatedAt: null, offers: stock(source) })));
  for (const direction of ["asc", "desc"]) {
    const pages = [];
    let cursor = null;
    do {
      const page = catalog.search("laptop performant", ["emag", "altex"], "all", direction, cursor);
      pages.push(...page.offers);
      cursor = page.next && decodeCatalogCursor(page.next);
    } while (cursor && pages.length <= 44);
    assert.equal(pages.length, 44);
    assert.equal(new Set(pages.map(offer => offer.source + ":" + offer.id)).size, 44);
    assert.deepEqual([...new Set(pages.map(offer => offer.currency))], ["EUR", "RON"]);
    const euros = pages.filter(offer => offer.currency === "EUR").map(offer => offer.priceBani);
    assert.deepEqual(euros, [...euros].sort((a, b) => direction === "asc" ? a - b : b - a));
  }
  assert.equal(decodeCatalogCursor("bad"), null);
});
