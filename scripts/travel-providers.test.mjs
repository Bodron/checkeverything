import assert from "node:assert/strict";
import test from "node:test";
import { load } from "cheerio";
import { detectTravelAccess, parseAirbnbOffers, parseBookingOffers, parseFlightProviderOffers, parseTravelMoney, parseVolaApiOffers } from "./live-travel-providers.mjs";

const criteria = { origin: "IAS", destination: "Roma", start: "2027-02-20", end: "2027-02-22", adults: 2 };

test("travel currencies preserve the source currency and both numeric formats", () => {
  assert.deepEqual(parseTravelMoney("RON 1,626.50"), {priceBani:162650,currency:"RON"});
  assert.deepEqual(parseTravelMoney("1.626,50 lei"), {priceBani:162650,currency:"RON"});
  assert.deepEqual(parseTravelMoney("312 €"), {priceBani:31200,currency:"EUR"});
  assert.equal(parseTravelMoney("Price unavailable"), null);
});

test("Booking uses current whole-stay prices with matching nights and occupancy", () => {
  const card = (name, config, query = "") => `<div data-testid="property-card"><a data-testid="title-link" href="/hotel/ro/${name}.html${query}"><div data-testid="title">${name}</div></a><span data-testid="price-for-x-nights">${config}</span><del>RON 1,700</del><span data-testid="price-and-discounted-price">RON 1,400.50</span><div data-testid="taxes-and-charges">Includes taxes and charges</div></div>`;
  const $ = load(card("stay", "2 nights, 2 adults") + card("wrong-party", "2 nights, 1 adult") + card("wrong-stay", "1 night, 2 adults") + card("wrong-date", "2 nights, 2 adults", "?checkin=2027-03-20"));
  const offers = parseBookingOffers($, criteria);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].priceBani, 140050);
  assert.equal(new URL(offers[0].url).searchParams.get("checkout"), criteria.end);
  assert.ok(offers[0].location.includes("Includes taxes"));
});

test("Airbnb reads discounted stay totals, excluding deposits, nightly prices and other dates", () => {
  const card = (room, price, dates = "check_in=2027-02-20&check_out=2027-02-22&adults=2") => `<div data-testid="card-container"><a href="/rooms/${room}?${dates}"></a><div data-testid="listing-card-name">Studio</div><div data-testid="price-availability-row">${price}</div></div>`;
  const offers = parseAirbnbOffers(load(card("1", "în total 449 lei 406 lei 406 lei în total, inițial 449 lei Plătește 0 lei astăzi") + card("2", "250 lei pe noapte") + card("3", "400 lei în total", "check_in=2027-02-20&check_out=2027-02-22&adults=1")), criteria);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].priceBani, 40600);
  assert.equal(offers[0].source, "airbnb");
});

test("Vola merges price batches, includes the service fee once and rejects other routes/dates", () => {
  const stage = (originCity, destinationCity, date) => ({originCity,destinationCity,departure:`${date}T05:25:00`,arrival:`${date}T09:00:00`,segments:[{originAirport:originCity,destinationAirport:destinationCity,marketingCarrier:"RO"}]});
  const flight = (travelHash, date = criteria.start, currency = "EUR") => ({travelHash,stages:[stage("IAS","ROM",date),stage("ROM","IAS",criteria.end)],tickets:[{fares:[{totalPrice:{amount:312.50,currency}}]}],fees:{transactionFee:{amount:54,currency:"EUR"}}});
  const first = {offersResult:{offers:[flight("a"),flight("b","2027-02-21"),flight("c",criteria.start,"RON")],translations:{carriers:{RO:"Tarom"}}}};
  const second = {offersResult:{offers:[flight("a"),{...flight("wrong-route"),stages:[stage("LON","ROM",criteria.start),stage("ROM","LON",criteria.end)]}]}};
  const offers = parseVolaApiOffers([first,second], criteria, "https://www.vola.ro/search_results?from=AIRPORT:IAS&to=CITY:ROM");
  assert.equal(offers.length, 1);
  assert.equal(offers[0].priceBani,36650);
  assert.equal(offers[0].currency,"EUR");
  assert.match(offers[0].name,/Tarom/);
});

test("flight providers normalize per-person prices and reject unknown price basis", () => {
  const kiwi = `<div data-test="ResultCardWrapper"><img alt="Wizz Air"><div>05:25 09:00 21:25 00:50</div><div><span data-test="ResultCardPrice">500 lei</span> per passenger</div></div>`;
  const sky = `<div data-testid="ticket"><img alt="Tarom"><div>05:25 09:00 21:25 00:50</div><div><span data-testid="price">900 lei</span> total for all passengers</div></div>`;
  assert.equal(parseFlightProviderOffers(load(kiwi), "kiwi", criteria, "https://www.kiwi.com/deep")[0].priceBani,100000);
  assert.equal(parseFlightProviderOffers(load(sky), "skyscanner", criteria, "https://www.skyscanner.ro/transport/flights")[0].priceBani,90000);
  assert.equal(parseFlightProviderOffers(load(sky.replace("total for all passengers", "")), "skyscanner", criteria, "https://www.skyscanner.ro/transport/flights").length,0);
});

test("blocked and verification pages are not mistaken for empty search results", () => {
  assert.equal(detectTravelAccess("https://www.skyscanner.ro/sttc/px/captcha-v2/index.html", "", 200), "verification");
  assert.equal(detectTravelAccess("https://www.kiwi.com/deep", "", 403), "blocked");
  assert.equal(detectTravelAccess("https://www.booking.com/searchresults.html", "0 properties are available", 200), null);
});
