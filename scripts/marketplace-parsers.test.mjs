import assert from "node:assert/strict";
import test from "node:test";
import { load } from "cheerio";
import { matchesMarketplaceTitle, parseMarketplacePrice, parseMarketplaceProducts } from "./live-marketplace-search.mjs";

test("listing prices keep the source currency and decimal cents", () => {
  assert.deepEqual(parseMarketplacePrice("18.990 €"), { priceBani: 1899000, currency: "EUR" });
  assert.deepEqual(parseMarketplacePrice("3 449,99 lei Prețul e negociabil"), { priceBani: 344999, currency: "RON" });
  assert.deepEqual(parseMarketplacePrice("1,299.99 RON"), { priceBani: 129999, currency: "RON" });
  assert.equal(parseMarketplacePrice("Schimb"), null);
  assert.equal(parseMarketplacePrice("Preț la cerere"), null);
});

test("PlayStation aliases match the model and reject PS4 with five games", () => {
  assert.equal(matchesMarketplaceTitle("Sony PS5 Slim 1TB", "playstation 5"), true);
  assert.equal(matchesMarketplaceTitle("Play station 5", "ps5"), true);
  assert.equal(matchesMarketplaceTitle("Playstation 4 + 5 Jocuri Disc", "playstation 5"), false);
  assert.equal(matchesMarketplaceTitle("BMW Seria 5 520d", "bmw seria 3"), false);
  assert.equal(matchesMarketplaceTitle("BMW Seria 3 320d", "bmw seria 3"), true);
});

test("Facebook uses current price, preserves free listings, and deduplicates", () => {
  const card = `<a href="/marketplace/item/123/?ref=search"><span dir="auto">2.000 RON</span><span dir="auto">2.500 RON</span><span dir="auto">PS5 Slim</span><span dir="auto">București</span><img src="https://example.com/photo.jpg"></a>`;
  const $ = load(card + card + `<a href="/marketplace/item/456/"><span dir="auto">Gratuit</span><span dir="auto">PlayStation 5</span><span dir="auto">Iași</span></a>`);
  const offers = parseMarketplaceProducts($, "facebook", "playstation 5", "https://www.facebook.com/marketplace/");
  assert.equal(offers.length, 2);
  assert.equal(offers[0].priceBani, 200000);
  assert.equal(offers[0].location, "București");
  assert.equal(offers[1].priceBani, 0);
});

test("LaJumate excludes the separate recommendation grid", () => {
  const card = (id, name) => `<a href="/ad/${id}"><h2>${name}</h2><div>1.500 lei</div></a>`;
  const $ = load(`<div>${card(1, "PS5 Slim")}</div><div>${card(2, "PS5 recomandare")}</div>`);
  const offers = parseMarketplaceProducts($, "lajumate", "playstation 5", "https://lajumate.ro/anunturi/c/playstation-5");
  assert.equal(offers.length, 1);
  assert.equal(offers[0].url, "https://lajumate.ro/ad/1");
});

test("Autovit reads gross price instead of a net or financing amount", () => {
  const $ = load(`<section><h2><a href="https://www.autovit.ro/autoturisme/anunt/bmw-ID123.html">BMW Seria 3 320d</a></h2><h3><span>18.990</span></h3><p>€</p><p>(15.695 € - net)</p><p>Rata 200 €</p></section>`);
  const offers = parseMarketplaceProducts($, "autovit", "bmw seria 3", "https://www.autovit.ro/autoturisme/q-bmw-seria-3");
  assert.equal(offers[0].priceBani, 1899000);
  assert.equal(offers[0].currency, "EUR");
});
