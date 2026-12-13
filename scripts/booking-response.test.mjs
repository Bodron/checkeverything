import assert from "node:assert/strict";
import test from "node:test";
import { load } from "cheerio";
import { inspectBookingResponse } from "./booking-response.mjs";

const input = {location:{destId:-1153613,destType:"CITY",searchString:"Brasov"},dates:{checkin:"2027-02-20",checkout:"2027-02-22"},nbAdults:2,nbRooms:1,doAvailabilityCheck:false};
function page({traffic = "bot", resultType = "Redirect", cards = false, escaped = false} = {}) {
  const meta = Buffer.from(JSON.stringify({ut:traffic,ip:"private-diagnostic-value",ua:"browser",session:"not-for-logs"})).toString("base64");
  const serialized = JSON.stringify({input});
  const field = `search(${escaped ? serialized.replaceAll('"', '\\"') : serialized})`;
  const store = {ROOT_QUERY:{searchQueries:{[field]:{__typename:resultType}}}};
  return load(`<meta name="booking-verification" content="${meta}"><script type="application/json" data-capla-store-data="apollo">${JSON.stringify(store)}</script>${cards ? '<div data-testid="property-card"></div>' : ''}`);
}

test("Booking bot redirect is distinguished from a successful empty search", () => {
  const rejected = inspectBookingResponse(page());
  assert.equal(rejected.blocked,true);
  assert.equal(rejected.searches[0].destinationId,-1153613);
  assert.equal(rejected.searches[0].checkin,input.dates.checkin);
  assert.equal(rejected.searches[0].adults,2);
  const empty = inspectBookingResponse(page({traffic:"human",resultType:"SearchQueryOutput"}));
  assert.equal(empty.blocked,false);
  assert.equal(empty.redirected,false);
  // doAvailabilityCheck:false can also occur in valid searches.
  assert.equal(empty.searches[0].doAvailabilityCheck,false);
});

test("Booking city fallback retains the bot verdict without leaking verification metadata", () => {
  const $ = page();
  $('script').remove();
  const report = inspectBookingResponse($,"https://www.booking.com/city/ro/brasov.html");
  assert.equal(report.blocked,true);
  assert.equal(report.searches.length,0);
  assert.doesNotMatch(JSON.stringify(report),/private-diagnostic-value|not-for-logs|session|\bip\b|\bua\b/);
});

test("Booking supports escaped SSR query keys and ignores malformed or absent metadata", () => {
  assert.equal(inspectBookingResponse(page({escaped:true})).searches[0].destinationId,-1153613);
  assert.equal(inspectBookingResponse(load('<meta name="booking-verification" content="invalid">')).blocked,false);
  assert.equal(inspectBookingResponse(page({cards:true,resultType:"SearchQueryOutput"})).blocked,false);
});
