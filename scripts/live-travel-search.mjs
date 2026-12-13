import { createHash } from "node:crypto";
import { load } from "cheerio";
import { chromium } from "playwright";
import { parseMarketplacePrice } from "./live-marketplace-search.mjs";

const clean = (value = "") => value.replace(/\s+/g, " ").trim();
const flightCards = ".KhL0De";
const tmOrigin = "https://travelminit.ro";
const result = (offers, checkedPages = 1) => ({ offers, checkedPages, coverage: "partial" });
const inaccessible = (access, note) => ({ ...result([], 0), access, note });

function id(source, key) {
  return createHash("sha256").update(source + ":" + key).digest("hex").slice(0, 24);
}

export function parseTravelminitOffers($, criteria) {
  const nights = Math.round((Date.parse(criteria.end) - Date.parse(criteria.start)) / 86_400_000);
  const offers = new Map();
  $(".acc-item__layout").each((_, node) => {
    const card = $(node);
    const name = clean(card.find(".acc-item__name").first().text());
    const href = card.find("a[href]").first().attr("href");
    if (!name || !href || !URL.canParse(href, tmOrigin)) return;
    const url = new URL(href, tmOrigin);
    if (url.origin !== tmOrigin) return;

    const configuration = clean(card.find(".price-block__configuration").first().text());
    const party = /^(\d+)\s+(?:oaspeți|oaspete),\s*(\d+)\s+(?:nopți|noapte)(?:,|$)/i.exec(configuration);
    if (!party || Number(party[1]) !== criteria.adults || Number(party[2]) !== nights) return;
    const price = parseMarketplacePrice(clean(card.find(".price-block__group .money--primary, .price-block__group .money--default").first().text()));
    if (!price?.priceBani || price.currency !== "RON") return;

    const key = id("travelminit", url.pathname);
    url.searchParams.set("checkin", criteria.start);
    url.searchParams.set("checkout", criteria.end);
    url.searchParams.set("adults", String(criteria.adults));
    const image = card.find('img[src^="https://"]').first().attr("src");
    offers.set(key, {
      id: key, source: "travelminit", restaurant: "Travelminit", name, category: "Cazări", ...price,
      url: url.href, image: image ?? null, location: configuration, updatedAt: new Date().toISOString(),
    });
  });
  return [...offers.values()];
}

export async function searchTravelminit(criteria, url, signal) {
  if (!url) return inaccessible("unreadable", "Destinația nu are o pagină de căutare disponibilă.");
  const response = await fetch(url, { signal, redirect: "follow", cache: "no-store" });
  if ([401, 403, 429].includes(response.status)) return inaccessible("blocked");
  if (response.status === 404) return inaccessible("unreadable", "Destinația nu are o pagină de căutare disponibilă.");
  if (!response.ok || new URL(response.url).origin !== tmOrigin) return inaccessible("unreadable");
  const actual = new URL(response.url);
  if ([["checkin", criteria.start], ["checkout", criteria.end], ["adults", String(criteria.adults)]]
    .some(([parameter, expected]) => actual.searchParams.get(parameter) !== expected)) return inaccessible("unreadable");
  const $ = load(await response.text());
  if (!$('input[name="dates"]').first().attr("value") || !$(".acc-item__layout").length) {
    return /nu (?:am găsit|există) (?:nicio|nici o|rezultate)|0 oferte/i.test($("main h1, main h2, title").text())
      ? result([]) : inaccessible("unreadable");
  }
  const offers = parseTravelminitOffers($, criteria);
  return offers.length ? result(offers) : inaccessible("unreadable", "Nu am putut confirma tarifele pentru perioada și numărul de persoane cerute.");
}

export function parseGoogleFlightOffers($, criteria, searchUrl) {
  const offers = new Map();
  $(flightCards).each((_, node) => {
    const card = $(node);
    const priceLabel = card.find('[aria-label$="Romanian lei"]').first().attr("aria-label") ?? "";
    const amount = /^(\d[\d,\s]*(?:\.\d{1,2})?) Romanian lei$/.exec(priceLabel)?.[1];
    const priceBani = amount ? Math.round(Number(amount.replace(/[,\s]/g, "")) * 100) : 0;
    const carrier = clean(card.find(".sSHqwe").first().text());
    const airports = [...new Set(card.find(".Ak5kof span").toArray().map(element => clean($(element).text())).filter(text => /^[A-Z]{3}$/.test(text)))];
    const departure = card.find('[aria-label^="Departure time:"]').first().attr("aria-label")?.slice(16, -1);
    const arrival = card.find('[aria-label^="Arrival time:"]').first().attr("aria-label")?.slice(14, -1);
    const duration = clean(card.find('[aria-label^="Total duration"]').first().text());
    const stops = clean(card.find('.BbR8Ec [aria-label$="flight."]').first().text());
    if (!Number.isSafeInteger(priceBani) || priceBani < 1 || !carrier || airports.length !== 2 || !departure || !arrival) return;

    const route = airports.join(" → ");
    const times = `${departure} – ${arrival}`;
    const details = [times, duration, stops === "Nonstop" ? "Direct" : stops.replace(" stops", " escale").replace(" stop", " escală")].filter(Boolean).join(" · ");
    const key = id("googleflights", JSON.stringify([criteria.start, criteria.end, route, carrier, times, duration, stops]));
    offers.set(key, {
      id: key, source: "googleflights", restaurant: "Google Flights", name: `${carrier} · ${route}`,
      category: "Zboruri", priceBani, currency: "RON", url: searchUrl, image: null, location: details,
      updatedAt: new Date().toISOString(),
    });
  });
  return [...offers.values()];
}

const airportName = (value) => clean((value ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, ""));
const cityAirports = {
  ROM: ["ROM", "FCO", "CIA"], PAR: ["PAR", "CDG", "ORY", "BVA"],
  LON: ["LON", "LHR", "LGW", "LTN", "STN", "LCY", "SEN"], MIL: ["MIL", "MXP", "LIN", "BGY"],
};

export function matchesFlightPlace(label, query, code) {
  const codes = cityAirports[code] ?? (code ? [code] : []);
  return codes.length ? codes.some(value => new RegExp(`\\b${value}\\b`, "i").test(label ?? ""))
    : Boolean(airportName(query)) && airportName(label).includes(airportName(query));
}
const dateLabel = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
let activeBrowsers = 0;
let verificationUntil = 0;

function flightVerification() {
  verificationUntil = Date.now() + 120_000;
  return inaccessible("verification", "Google Flights cere verificare în browser. Tarifele sunt indisponibile momentan.");
}

export async function searchGoogleFlights(criteria, url, expected, signal) {
  if (Date.now() < verificationUntil) return inaccessible("verification", "Google Flights cere verificare în browser. Încearcă mai târziu.");
  if (activeBrowsers >= 2) return inaccessible("unreadable", "Google Flights este ocupat momentan. Reîncearcă.");
  activeBrowsers++;
  let browser;
  let page;
  const close = () => { void browser?.close().catch(() => undefined); };
  signal.addEventListener("abort", close, { once: true });
  try {
    browser = await chromium.launch({ headless: true, timeout: 12_000, args: ["--disable-quic"] });
    signal.throwIfAborted();
    page = await browser.newPage({ locale: "en-US" });
    page.setDefaultTimeout(7500);
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 14_000 });
    if (new URL(page.url()).pathname.startsWith("/sorry/")) return flightVerification();
    if ([401, 403, 429].includes(response?.status())) return inaccessible("blocked");
    const consent = page.getByRole("button", { name: "Reject all", exact: true }).first();
    if (await consent.isVisible()) await consent.click();
    const firstFare = page.locator(`${flightCards} [aria-label$="Romanian lei"]`).first();
    const noFlights = page.getByText(/no (?:matching )?flights (?:found|available)/i).first();
    await firstFare.or(noFlights).first().waitFor({ state: "attached" });
    const from = await page.locator('input[aria-label^="Where from?"]').first().getAttribute("aria-label");
    const to = await page.locator('input[aria-label^="Where to?"]').first().getAttribute("aria-label");
    const actualStart = await page.locator('input[aria-label="Departure"]').first().inputValue();
    const returnInput = page.locator('input[aria-label="Return"]').first();
    const actualEnd = await returnInput.count() ? await returnInput.inputValue() : "";
    if (!matchesFlightPlace(from, criteria.origin, expected.origin) || !matchesFlightPlace(to, criteria.destination, expected.destination)
      || actualStart !== dateLabel.format(new Date(criteria.start)) || actualEnd !== (criteria.end ? dateLabel.format(new Date(criteria.end)) : "")) {
      return inaccessible("unreadable", "Nu am putut confirma ruta și datele. Încearcă și codurile aeroporturilor, de exemplu IAS și FCO.");
    }

    const passengers = page.getByRole("button", { name: /change number of passengers/i });
    if (criteria.adults > 1) {
      const firstPrice = await firstFare.getAttribute("aria-label").catch(() => null);
      await passengers.click();
      const addAdult = page.getByRole("button", { name: "Add adult", exact: true });
      for (let count = 1; count < criteria.adults; count++) await addAdult.click();
      await page.getByRole("button", { name: "Done", exact: true }).click();
      if (firstPrice) {
        await page.waitForFunction(({ selector, firstPrice }) => {
          const label = document.querySelector(selector)?.getAttribute("aria-label");
          return label && label !== firstPrice;
        }, { selector: `${flightCards} [aria-label$="Romanian lei"]`, firstPrice });
      } else {
        await firstFare.waitFor({ state: "attached" });
      }
    }
    const passengerLabel = await passengers.getAttribute("aria-label");
    if (Number(passengerLabel?.match(/^\d+/)?.[0]) !== criteria.adults) return inaccessible("unreadable");

    if (await noFlights.isVisible() && await firstFare.count() === 0) return result([]);
    const currentUrl = new URL(page.url());
    const direct = currentUrl.origin === "https://www.google.com" && currentUrl.pathname.startsWith("/travel/flights")
      ? currentUrl.href : url;
    const offers = parseGoogleFlightOffers(load(await page.content()), criteria, direct);
    return offers.length ? result(offers) : inaccessible("unreadable");
  } catch {
    signal.throwIfAborted();
    if (page && new URL(page.url()).pathname.startsWith("/sorry/")) return flightVerification();
    return inaccessible("unreadable", "Google Flights nu a returnat tarife confirmate pentru căutarea aceasta.");
  } finally {
    signal.removeEventListener("abort", close);
    try { await browser?.close(); } finally { activeBrowsers--; }
  }
}
