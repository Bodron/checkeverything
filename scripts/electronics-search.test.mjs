import assert from "node:assert/strict";
import test from "node:test";
import { load } from "cheerio";
import { parseElectronicsProducts, parseElectronicsMetadata, validGtin } from "./live-electronics-search.mjs";
import { groupElectronicsOffers } from "../lib/electronics-grouping.ts";

const offer = (id, fields = {}) => ({ id, source: "emag", restaurant: "eMAG", name: "Sony consola 1TB", category: "", priceBani: 10000, url: `https://www.emag.ro/${id}`, image: null, condition: "new", ...fields });

test("eMAG reads integral price, not old price or instalments", () => {
  const $ = load(`<div class="card-item"><a class="card-v2-title" href="/consola/pd/AAA/">Sony PlayStation 5 Slim 1TB</a><p>12 rate de 100 lei</p><del>7.000 lei</del><p class="product-new-price">6.499<sup><small>,</small>99</sup> Lei</p></div>`);
  assert.equal(parseElectronicsProducts($, "emag", "ps5", "https://www.emag.ro/search/ps5")[0].priceBani, 649999);
});

test("Flanco reads reduced price without adding a second decimal comma", () => {
  const $ = load(`<li class="product-item"><a class="product-item-link" href="/laptop.html">Laptop Lenovo 16GB</a><div class="price-final_price"><div class="pretVechi"><span class="price">12.999,<sup>99</sup> lei</span></div><span class="special-price"><span class="price">9.999,<sup>99</sup> lei</span></span></div></li>`);
  assert.equal(parseElectronicsProducts($, "flanco", "laptop lenovo", "https://www.flanco.ro/")[0].priceBani, 999999);
});

test("evoMAG superscript cents have an implicit decimal comma", () => {
  const $ = load(`<div class="nice_product_container"><h2 class="npi_name"><a href="/ps5.html">PlayStation 5</a></h2><div class="npi_price"><p>6.499<sup>99</sup><span>lei</span></p></div></div>`);
  assert.equal(parseElectronicsProducts($, "evomag", "ps5", "https://www.evomag.ro/")[0].priceBani, 649999);
});

test("metadata is scoped to the exact product and validates GTIN checksums", () => {
  const url = "https://www.emag.ro/ps5/pd/AAA/";
  const $ = load(`<script type="application/ld+json">${JSON.stringify({ "@type": "Product", url, gtin13: "4006381333931", mpn: "1000049742", brand: {name: "Sony"}, itemCondition: "https://schema.org/NewCondition", offers: { seller: {name: "Seller A"} } })}</script>`);
  assert.equal(parseElectronicsMetadata($, url).seller, "Seller A");
  assert.equal(parseElectronicsMetadata($, url).condition, "new");
  assert.deepEqual(parseElectronicsMetadata($, "https://www.emag.ro/other"), {});
  assert.equal(validGtin("4006381333931"), "4006381333931");
  assert.equal(validGtin("4006381333932"), undefined);
});

test("grouping needs explicit identifiers and preserves condition and capacity", () => {
  assert.equal(groupElectronicsOffers([offer("a"), offer("b")]).length, 2);
  assert.equal(groupElectronicsOffers([offer("a", {ean: "4006381333931"}), offer("b", {ean: "4006381333931"})]).length, 1);
  assert.equal(groupElectronicsOffers([offer("a", {ean: "4006381333931"}), offer("b", {ean: "4006381333931", condition: "open-box"})]).length, 2);
  assert.equal(groupElectronicsOffers([offer("a", {brand:"Sony",mpn:"MODEL-123",name:"Sony 1TB"}), offer("b", {brand:"Sony",mpn:"MODEL-123",name:"Sony 2TB"})]).length, 2);
});

test("an incomplete title cannot join conflicting colour variants indirectly", () => {
  const shared = {brand: "Sony", mpn: "MODEL-123"};
  const groups = groupElectronicsOffers([offer("a", shared), offer("b", {...shared,name:"Sony 1TB White"}), offer("c", {...shared,name:"Sony 1TB Black"})]);
  assert.equal(groups.length, 2);
});
