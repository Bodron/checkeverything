import { createHash } from "node:crypto";
import { load } from "cheerio";
import { chromium } from "playwright";
import { parseMarketplacePrice } from "./live-marketplace-search.mjs";
import { inspectBookingResponse } from "./booking-response.mjs";

const clean = (text = "") => text.replace(/\s+/g, " ").trim();
const readableText = node => node?.type === "text" ? node.data : (node?.children ?? []).map(readableText).join(" ");
const normalize = (text = "") => clean(text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase());
const key = (source, value) => createHash("sha256").update(`${source}:${value}`).digest("hex").slice(0, 24);
const names = { booking: "Booking.com", airbnb: "Airbnb", vola: "Vola.ro", kiwi: "Kiwi.com", skyscanner: "Skyscanner" };
const result = (offers, extra = {}) => ({ offers, checkedPages: 1, coverage: "partial", ...extra });
const unavailable = (source, access, reason) => result([], { checkedPages: 0, access, note: `${names[source]}: ${reason}` });
const nights = criteria => Math.round((Date.parse(criteria.end) - Date.parse(criteria.start)) / 86400000);

export function parseTravelMoney(text) {
  const value = clean(text);
  const match = /(?:(RON|lei|EUR|€|USD|\$|GBP|£)\s*([\d][\d\s.,]*)|([\d][\d\s.,]*)\s*(RON|lei|EUR|€|USD|\$|GBP|£))(?![a-z])/i.exec(value);
  if (!match) return null;
  const unit = (match[1] ?? match[4]).toUpperCase();
  const currency = /RON|LEI/.test(unit) ? "RON" : /EUR|€/.test(unit) ? "EUR" : /USD|\$/.test(unit) ? "USD" : "GBP";
  const amount = match[2] ?? match[3];
  const parsed = parseMarketplacePrice(`${amount} RON`);
  return parsed?.priceBani > 0 ? { priceBani: parsed.priceBani, currency } : null;
}

function offer(source, name, url, money, location, image = null, identity = url) {
  return { id: key(source, identity), source, restaurant: names[source], name, category: ["booking", "airbnb"].includes(source) ? "Cazări" : "Zboruri", ...money, url, image, location, updatedAt: new Date().toISOString() };
}

function safeUrl(href, base, allowedPath) {
  if (!href || !URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  if (url.protocol !== "https:" || url.hostname !== new URL(base).hostname || !allowedPath.test(url.pathname)) return null;
  return url;
}

export function parseBookingOffers($, criteria) {
  const offers = new Map();
  $('[data-testid="property-card"]').each((_, node) => {
    const card = $(node);
    const name = clean(card.find('[data-testid="title"]').first().text());
    const url = safeUrl(card.find('a[data-testid="title-link"], a[href*="/hotel/"]').first().attr("href"), "https://www.booking.com", /^\/hotel\//);
    const config = clean(card.find('[data-testid="price-for-x-nights"]').text());
    const countNights = config.match(/(\d+)\s*(?:nights?|nopți|noapte)/i)?.[1];
    const countAdults = config.match(/(\d+)\s*(?:adults?|adulți|adult)/i)?.[1];
    if (!name || !url || Number(countNights) !== nights(criteria) || Number(countAdults) !== criteria.adults) return;
    // Do not mix undated recommendations or a different stay into the requested totals.
    if ([['checkin', criteria.start], ['checkout', criteria.end]].some(([parameter, expected]) => url.searchParams.has(parameter) && url.searchParams.get(parameter) !== expected)) return;
    const money = parseTravelMoney(card.find('[data-testid="price-and-discounted-price"]').first().text());
    if (!money) return;
    url.searchParams.set("checkin", criteria.start);
    url.searchParams.set("checkout", criteria.end);
    url.searchParams.set("group_adults", String(criteria.adults));
    const taxes = clean(card.find('[data-testid="taxes-and-charges"]').text());
    const image = card.find('img[data-testid="image"], img').first().attr("src") ?? null;
    offers.set(url.pathname, offer("booking", name, url.href, money, `${criteria.adults} adulți · ${nights(criteria)} nopți${taxes ? ` · ${taxes}` : ""}`, image, url.pathname));
  });
  return [...offers.values()];
}

export function parseAirbnbOffers($, criteria) {
  const offers = new Map();
  $('[data-testid="card-container"]').each((_, node) => {
    const card = $(node);
    const url = safeUrl(card.find('a[href*="/rooms/"]').first().attr("href"), "https://www.airbnb.com.ro", /^\/rooms\/\d+/);
    if (!url || [["check_in", criteria.start], ["check_out", criteria.end], ["adults", String(criteria.adults)]].some(([parameter, expected]) => url.searchParams.get(parameter) !== expected)) return;
    const name = clean(card.find('[data-testid="listing-card-name"]').first().text() || card.find('[data-testid="listing-card-title"]').first().text());
    const pricing = clean(card.find('[data-testid="price-availability-row"]').text());
    // Use the accessible TOTAL, after any discount. Exclude nightly rates and today's deposit.
    const total = pricing.match(/([\d][\d\s.,]*\s*(?:lei|RON|EUR|€|USD|\$|GBP|£))\s*(?:în total|in total|total)(?:\b|,|$)/i)
      ?? pricing.match(/(?:total|în total)\s*([\d][\d\s.,]*\s*(?:lei|RON|EUR|€|USD|\$|GBP|£))/i);
    const money = total ? parseTravelMoney(total[1]) : null;
    if (!name || !money) return;
    const image = card.find('img[src^="https://"]').first().attr("src") ?? null;
    url.search = new URLSearchParams({ check_in: criteria.start, check_out: criteria.end, adults: String(criteria.adults), currency: money.currency }).toString();
    offers.set(url.pathname, offer("airbnb", name, url.href, money, `${criteria.adults} adulți · ${nights(criteria)} nopți · preț total afișat`, image, url.pathname));
  });
  return [...offers.values()];
}

export function parseVolaApiOffers(payloads, criteria, searchUrl) {
  const offers = new Map();
  const translations = Object.assign({}, ...payloads.map(payload => payload.offersResult?.translations?.carriers ?? {}));
  const query = new URL(searchUrl).searchParams;
  const origin = query.get("from")?.split(":")[1];
  const destination = query.get("to")?.split(":")[1];
  const placeMatches = (stage, from, to) => (stage.originCity === from || stage.segments?.[0]?.originAirport === from)
    && (stage.destinationCity === to || stage.segments?.at(-1)?.destinationAirport === to);
  for (const payload of payloads) for (const item of payload.offersResult?.offers ?? []) {
    const stages = item.stages ?? [];
    if (stages.length !== (criteria.end ? 2 : 1) || !stages[0].departure?.startsWith(criteria.start) || !placeMatches(stages[0], origin, destination)
      || (criteria.end && (!stages[1].departure?.startsWith(criteria.end) || !placeMatches(stages[1], destination, origin)))) continue;
    // Each ticket's fare is already the whole party total. Add the transaction fee once.
    const tickets = (item.tickets ?? []).map(ticket => [...(ticket.fares ?? [])].sort((a,b) => a.totalPrice?.amount - b.totalPrice?.amount)[0]?.totalPrice);
    const fee = item.fees?.transactionFee;
    if (!tickets.length || tickets.some(price => !price || !Number.isFinite(price.amount) || price.amount <= 0)) continue;
    const currency = tickets[0].currency;
    if (!/^(RON|EUR|GBP|USD)$/.test(currency) || tickets.some(price => price.currency !== currency)
      || (fee && (fee.currency !== currency || !Number.isFinite(fee.amount) || fee.amount < 0))) continue;
    const priceBani = Math.round((tickets.reduce((sum, price) => sum + price.amount, 0) + (fee?.amount ?? 0)) * 100);
    if (!Number.isSafeInteger(priceBani) || priceBani <= 0) continue;
    const carriers = [...new Set(stages.flatMap(stage => stage.segments ?? []).map(segment => segment.marketingCarrier))]
      .map(code => typeof translations[code] === "string" ? translations[code] : translations[code]?.name ?? code).filter(Boolean).join(", ");
    const details = stages.map((stage, index) => {
      const stops = stage.segments.length - 1;
      const arrival = stage.arrival?.slice(0,10) === stage.departure.slice(0,10) ? stage.arrival.slice(11,16) : stage.arrival?.replace("T", " ").slice(0,16) ?? "";
      return `${index ? "Retur " : ""}${stage.departure.slice(0,10)} ${stage.departure.slice(11,16)} → ${arrival} · ${stops === 0 ? "direct" : stops === 1 ? "1 escală" : `${stops} escale`}`;
    }).join(" · ");
    const identity = item.travelHash ?? JSON.stringify(stages);
    offers.set(identity, offer("vola", `${carriers || "Zbor"} · ${criteria.origin} → ${criteria.destination}`, searchUrl,
      { priceBani, currency }, `${details}${fee ? ` · include taxa de serviciu ${fee.amount} ${currency}` : ""}`, null, identity));
  }
  return [...offers.values()];
}

export const flightProviderSelectors = {
  kiwi: '[data-test="ResultCardWrapper"]',
  skyscanner: '[data-testid="ticket"], [class*="FlightsResults_dayViewItem__"]',
};

export function parseFlightProviderOffers($, source, criteria, searchUrl) {
  const offers = new Map();
  const globalText = clean($("footer, [data-testid='price-disclaimer']").text());
  $(flightProviderSelectors[source]).each((_, node) => {
    const card = $(node);
    const priceNode = source === "kiwi" ? card.find('[data-test="ResultCardPrice"]').first() : card.find('[class*="Price_mainPrice"], [data-testid="price"]').first();
    const money = parseTravelMoney(priceNode.text());
    if (!money) return;
    const text = clean(readableText(node));
    const basis = `${clean(readableText(priceNode.parent().get(0)))} ${globalText.slice(-2500)}`;
    const perPerson = /per (?:adult|person|passenger)|(?:pe|pentru o) persoan[ăa]|\/\s*(?:pers|adult)/i.test(basis);
    const groupTotal = /total (?:price|for|pentru)|(?:preț|pret) total|for all|pentru toți|pentru toti|price for \d+ (?:adults?|passengers?)/i.test(basis);
    // A card must declare the price basis; a per-adult quote is normalized to the whole party.
    if (!perPerson && !groupTotal) return;
    const times = [...text.matchAll(/\b\d{1,2}:\d{2}\b/g)].map(match => match[0]);
    if (times.length < (criteria.end ? 4 : 2)) return;
    const images = card.find('img[alt]').map((_, image) => clean($(image).attr("alt"))).get().filter(Boolean);
    const carrier = [...new Set(images)].join(", ") || "Zbor";
    const link = safeUrl(card.find('a[href]').first().attr("href"), source === "kiwi" ? "https://www.kiwi.com" : "https://www.skyscanner.ro", /^\/(?:deep|en\/|ro\/|transport\/)/);
    const identity = JSON.stringify([criteria.start, criteria.end, text.replace(priceNode.text(), "")]);
    offers.set(identity, offer(source, `${carrier} · ${criteria.origin} → ${criteria.destination}`, link?.href ?? searchUrl,
      { ...money, priceBani: money.priceBani * (perPerson ? criteria.adults : 1) },
      `${times.join(" – ")} · ${criteria.adults} adulți${perPerson ? " · total calculat din tariful pe persoană" : " · preț total"}`, null, identity));
  });
  return [...offers.values()];
}

export function detectTravelAccess(url, text, status) {
  if (/captcha|\/sorry\//i.test(new URL(url).pathname) || /are you a person or a robot|verify (?:that )?you(?:'re| are) human|confirm you are human|verifică dacă ești om|robot verification|security check/i.test(text)) return "verification";
  if ([401, 403, 429].includes(status) || /access denied|request blocked|too many requests/i.test(text)) return "blocked";
  return null;
}

// A small queue bounds Chromium processes without dropping other providers' requests.
let active = 0;
const waiting = [];
async function acquire(signal) {
  signal.throwIfAborted();
  if (active < 2) { active++; return; }
  await new Promise((resolve, reject) => {
    const entry = { resolve: () => { signal.removeEventListener("abort", abort); resolve(); } };
    const abort = () => { const index = waiting.indexOf(entry); if (index >= 0) waiting.splice(index, 1); reject(signal.reason); };
    waiting.push(entry);
    signal.addEventListener("abort", abort, { once: true });
  });
}
function release() { const next = waiting.shift(); if (next) next.resolve(); else active--; }

async function acceptNecessaryCookies(page, source) {
  const labels = source === "booking" ? ["Decline", "Respinge", "Reject all"] : source === "airbnb" ? ["Doar cele necesare", "Only necessary"] : source === "kiwi" ? ["Reject all", "Necessary only"] : ["Reject all", "Respinge toate"];
  for (const name of labels) {
    const button = page.getByRole("button", { name, exact: true }).first();
    if (await button.isVisible()) { await button.click(); return; }
  }
}

async function prepareBooking(page, criteria) {
  // ss by itself can leave Booking's destination unresolved. Select an actual autocomplete result.
  const input = page.locator('input[name="ss"]').first();
  if (!await input.count() || await page.locator('[data-testid="property-card"]').count()) return;
  await acceptNecessaryCookies(page, "booking");
  await input.fill(criteria.destination);
  const suggestions = page.locator('[role="option"], [data-testid="autocomplete-result"]');
  const query = normalize(criteria.destination.split(",")[0]);
  // Booking initially shows popular destinations. Wait for the typed destination,
  // rather than failing before the autocomplete request finishes.
  await page.waitForFunction(query => [...document.querySelectorAll('[role="option"], [data-testid="autocomplete-result"]')]
    .some(element => (element.textContent ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().includes(query)), query, { timeout: 10000 });
  const values = await suggestions.allTextContents();
  const index = values.findIndex(value => normalize(value).includes(query));
  if (index < 0) throw new Error("destination-not-confirmed");
  await suggestions.nth(index).click();
  await page.locator('[data-testid="searchbox-dates-container"]').click();
  for (const date of [criteria.start, criteria.end]) {
    const day = page.locator(`[data-date="${date}"]`).first();
    for (let month = 0; month < 24 && !await day.isVisible(); month++) {
      await page.getByRole("button", { name: /next month|luna următoare/i }).click();
    }
    await day.click();
  }
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
    page.getByRole("button", { name: /^(Search|Caută)$/ }).click(),
  ]);
  const actual = new URL(page.url());
  if (!actual.pathname.includes("searchresults")) return false;
  // Retain Booking's resolved destination, with exact occupancy and stay dates.
  if (actual.searchParams.has("dest_id")) {
    actual.searchParams.set("checkin", criteria.start);
    actual.searchParams.set("checkout", criteria.end);
    actual.searchParams.set("group_adults", String(criteria.adults));
    actual.searchParams.set("no_rooms", "1");
    actual.searchParams.set("group_children", "0");
    actual.searchParams.set("selected_currency", "RON");
    if (actual.href !== page.url()) await page.goto(actual.href, { waitUntil: "domcontentloaded" });
  }
  return true;
}

const selectors = {
  booking: '[data-testid="property-card"]', airbnb: '[data-testid="card-container"]',
  vola: '[data-testid="flight-offer"]', ...flightProviderSelectors,
};
const emptyPattern = /no (?:matching )?(?:flights|properties|stays|results) (?:were |are )?(?:found|available)|0 properties are available|nu (?:am găsit|există) (?:zboruri|cazări|rezultate)|no results found/i;

export async function searchTravelProvider(source, criteria, url, signal) {
  await acquire(signal);
  let browser;
  let page;
  let status;
  const close = () => { void browser?.close().catch(() => undefined); };
  signal.addEventListener("abort", close, { once: true });
  try {
    browser = await chromium.launch({ headless: true, timeout: 12000, args: ["--disable-quic"] });
    signal.throwIfAborted();
    page = await browser.newPage({ locale: source === "vola" || source === "airbnb" ? "ro-RO" : "en-GB" });
    page.setDefaultTimeout(12000);
    page.setDefaultNavigationTimeout(25000);
    await page.route("**/*", route => ["font", "media"].includes(route.request().resourceType()) ? route.abort() : route.continue());
    const volaPayloads = [];
    const volaResponses = [];
    let discoveryId;
    let volaFinished = false;
    if (source === "vola") page.on("response", response => {
      const endpoint = new URL(response.url());
      if (endpoint.origin !== "https://api.ith.toys" || !endpoint.pathname.startsWith("/gateway/discover")) return;
      const work = (async () => {
        const data = await response.json();
        if (endpoint.pathname === "/gateway/discover" && response.request().method() === "POST") {
          const sent = response.request().postDataJSON();
          if (sent.passengers?.adults === criteria.adults && sent.dates?.departureFrom === criteria.start && sent.dates?.departureTo === criteria.start
            && (criteria.end ? sent.dates?.returnFrom === criteria.end && sent.dates?.returnTo === criteria.end : !sent.dates?.returnFrom)) discoveryId = data.discoveryId;
        }
        if (discoveryId && data.discoveryId === discoveryId) {
          volaPayloads.push(data);
          if (data.status === "FINISHED") volaFinished = true;
        }
      })().catch(() => undefined);
      volaResponses.push(work);
    });
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    status = response?.status();
    let body = await page.locator("body").innerText();
    let access = detectTravelAccess(page.url(), body.slice(0,4000), status);
    if (access) return unavailable(source, access, access === "verification" ? "site-ul cere verificare în browser." : "site-ul a restricționat accesul automat.");
    if (source === "booking") {
      await page.locator('input[name="ss"], [data-testid="property-card"]').first().waitFor({ timeout: 20000 });
    }
    await acceptNecessaryCookies(page, source);
    if (source === "booking" && await prepareBooking(page, criteria) === false) {
      const diagnostics = inspectBookingResponse(load(await page.content()), page.url());
      if (diagnostics.blocked) return unavailable(source, "blocked", "site-ul a identificat accesul automat și a redirecționat căutarea către o pagină fără tarife. Verifică prețurile direct pe site.");
      return unavailable(source, "unreadable", "site-ul a redirecționat căutarea către o pagină fără tarife. Destinația și datele au fost trimise, dar prețurile nu au putut fi confirmate.");
    }
    if (source === "vola") {
      const deadline = Date.now() + 45000;
      while (!volaFinished && Date.now() < deadline) {
        signal.throwIfAborted();
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      await Promise.all(volaResponses);
      const offers = parseVolaApiOffers(volaPayloads, criteria, page.url());
      return offers.length || (discoveryId && volaFinished) ? result(offers) : unavailable(source, "unreadable", "nu am putut confirma tarifele pentru ruta, datele și adulții selectați.");
    }
    await page.waitForFunction(({ selector, empty }) => Boolean(document.querySelector(selector)) || new RegExp(empty, "i").test(document.body.innerText) || /captcha|\/sorry\//i.test(location.pathname), { selector: selectors[source], empty: emptyPattern.source }, { timeout: source === "vola" ? 40000 : 25000 });
    body = await page.locator("body").innerText();
    access = detectTravelAccess(page.url(), body.slice(0,4000), status);
    if (access) return unavailable(source, access, access === "verification" ? "site-ul cere verificare în browser." : "site-ul a restricționat accesul automat.");
    // Allow hydrated price components to finish before parsing their accessible totals.
    if (source === "airbnb") await page.locator('[data-testid="price-availability-row"]').filter({ hasText: /lei|RON|EUR|€/ }).first().waitFor();
    const $ = load(await page.content());
    if (source === "booking" && inspectBookingResponse($, page.url()).blocked) {
      return unavailable(source, "blocked", "site-ul a identificat accesul automat și nu a returnat tarife pentru căutare. Verifică prețurile direct pe site.");
    }
    const offers = source === "booking" ? parseBookingOffers($, criteria) : source === "airbnb" ? parseAirbnbOffers($, criteria)
      : parseFlightProviderOffers($, source, criteria, page.url());
    if (offers.length) return result(offers);
    // An empty page without a confirmed destination is an extraction error, never a zero-price result.
    const actual = new URL(page.url());
    const resolved = source !== "booking" || Boolean(actual.searchParams.get("dest_id"));
    return resolved && emptyPattern.test(body) ? result([]) : unavailable(source, "unreadable", "nu am putut confirma tarifele pentru ruta/destinația, datele și adulții selectați.");
  } catch (error) {
    if (signal.aborted) throw error;
    if (source === "booking" && page) {
      const html = await page.content().catch(() => "");
      if (inspectBookingResponse(load(html), page.url()).blocked) return unavailable(source, "blocked", "site-ul a identificat accesul automat și a returnat o pagină fără tarife. Verifică prețurile direct pe site.");
    }
    const body = page ? await page.locator("body").innerText({ timeout: 1000 }).catch(() => "") : "";
    const access = page ? detectTravelAccess(page.url(), body.slice(0,4000), status) : null;
    return unavailable(source, access ?? "unreadable", access === "verification" ? "site-ul cere verificare în browser." : access === "blocked" ? "site-ul a restricționat accesul automat." : "căutarea nu a returnat tarife confirmate. Poți verifica direct pe site.");
  } finally {
    signal.removeEventListener("abort", close);
    try { await browser?.close().catch(() => undefined); } finally { release(); }
  }
}
