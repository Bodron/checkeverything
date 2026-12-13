import assert from "node:assert/strict";
import test from "node:test";
import { load } from "cheerio";
import { matchesFlightPlace, parseGoogleFlightOffers, parseTravelminitOffers } from "./live-travel-search.mjs";

const criteria = { start: "2027-02-20", end: "2027-02-22", adults: 2 };

test("accommodation prices use the current rate for the requested party and stay length", () => {
  const stay = (href, configuration) => `<article class="acc-item__layout">
    <h3 class="acc-item__name">Cazare</h3><a href="${href}">Vezi</a>
    <div class="price-block__group">
      <span class="money--muted">1.530 RON</span><span class="money--primary">1.400,50 RON</span>
      <p class="price-block__configuration">${configuration}</p>
    </div>
  </article>`;
  const $ = load(stay("/cazare", "2 oaspeți, 2 nopți, cu mic dejun") + stay("/o-noapte", "2 oaspeți, 1 noapte") + stay("/un-oaspete", "1 oaspete, 2 nopți"));
  const [offer, ...rest] = parseTravelminitOffers($, criteria);
  assert.equal(rest.length, 0);
  assert.equal(offer.priceBani, 140050);
  assert.equal(new URL(offer.url).searchParams.get("checkout"), criteria.end);
});

test("flight prices use distinct itinerary rows and skip summary or other currencies", () => {
  const flight = (priceLabel) => `<div class="KhL0De">
    <span aria-label="Departure time: 5:25 AM."></span><span aria-label="Arrival time: 7:30 PM."></span>
    <div class="sSHqwe">TAROM, KLM</div>
    <div class="Ak5kof"><span>IAS</span><span>IAS</span><span>FCO</span><span>FCO</span></div>
    <div class="BbR8Ec"><span aria-label="2 stops flight.">2 stops</span></div>
    <span aria-label="Total duration 15 hr.">15 hr</span><span aria-label="${priceLabel}"></span>
  </div>`;
  const $ = load(`<div aria-label="500 Romanian lei"></div>${flight("1,626 Romanian lei").repeat(2)}${flight("120 Euros")}`);
  const [offer, ...rest] = parseGoogleFlightOffers($, criteria, "https://www.google.com/travel/flights");
  assert.equal(rest.length, 0);
  assert.equal(offer.priceBani, 162600);
  assert.equal(offer.name, "TAROM, KLM · IAS → FCO");
});

test("city airport codes accept their airports without accepting another destination", () => {
  assert.equal(matchesFlightPlace("Where to? Rome FCO", "Roma", "ROM"), true);
  assert.equal(matchesFlightPlace("Where to? London Heathrow LHR", "Londra", "LON"), true);
  assert.equal(matchesFlightPlace("Where to? Paris CDG", "Roma", "ROM"), false);
  assert.equal(matchesFlightPlace("Where from? Iași IAS", "Iași", "IAS"), true);
  assert.equal(matchesFlightPlace("Where to? Iași IAS", "București", "OTP"), false);
});
