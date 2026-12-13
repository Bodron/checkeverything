import { createHash } from "node:crypto";

const result = offers => ({ offers, checkedPages: 1, coverage: "partial" });
const unavailable = (access, note) => ({ ...result([]), checkedPages: 0, access, note: `Booking.com: ${note}` });
const normalize = value => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const localized = value => typeof value === "string" ? value : value?.ro ?? value?.["en-gb"] ?? Object.values(value ?? {}).find(item => typeof item === "string") ?? "";
const cityAliases = { bucharest: "bucuresti", vienna: "viena", rome: "roma", london: "londra", prague: "praga", munich: "munchen" };
const cityName = value => cityAliases[normalize(value)] ?? normalize(value);

export function bookingDemandConfig(env = process.env) {
  const key = env.BOOKING_DEMAND_API_KEY?.trim();
  const affiliateId = env.BOOKING_AFFILIATE_ID?.trim();
  return key && /^\d+$/.test(affiliateId ?? "") ? {
    key, affiliateId, sandbox: env.BOOKING_DEMAND_ENVIRONMENT === "sandbox",
    country: /^[a-z]{2}$/.test(env.BOOKING_BOOKER_COUNTRY ?? "") ? env.BOOKING_BOOKER_COUNTRY : "ro",
  } : null;
}

export function parseBookingDemandOffers(search, details, criteria) {
  if (!Array.isArray(search?.data) || !Array.isArray(details?.data)) return null;
  const properties = new Map(details.data.map(property => [property.id, property]));
  const offers = [];
  for (const quote of search.data) {
    const property = properties.get(quote.id);
    const name = localized(property?.name);
    const amount = quote.price?.total?.booker_currency;
    const priceBani = typeof amount === "number" ? Math.round(amount * 100) : 0;
    const currency = quote.currency?.booker;
    if (!name || !Number.isSafeInteger(priceBani) || priceBani <= 0 || !/^[A-Z]{3}$/.test(currency ?? "") || !URL.canParse(quote.url ?? "")) continue;
    const url = new URL(quote.url);
    if (url.protocol !== "https:" || !["booking.com", "www.booking.com"].includes(url.hostname) || !url.pathname.startsWith("/hotel/")) continue;
    // Keep the API's property URL and attribution, adding only the requested stay/party.
    url.searchParams.set("checkin", criteria.start);
    url.searchParams.set("checkout", criteria.end);
    url.searchParams.set("group_adults", String(criteria.adults));
    url.searchParams.set("no_rooms", "1");
    url.searchParams.set("group_children", "0");
    const photo = property.photos?.find(item => item.main_photo) ?? property.photos?.[0];
    const image = photo?.url?.standard ?? photo?.url?.thumbnail_large ?? null;
    const nights = Math.round((Date.parse(criteria.end) - Date.parse(criteria.start)) / 86400000);
    offers.push({ id: createHash("sha256").update(JSON.stringify(["booking",quote.id,criteria.start,criteria.end,criteria.adults])).digest("hex").slice(0,24),
      source: "booking", restaurant: "Booking.com", name, category: "Cazări", priceBani, currency, url: url.href,
      image: typeof image === "string" && image.startsWith("https://") ? image : null,
      location: `${criteria.adults} adulți · ${nights} nopți · preț total cu taxe`, updatedAt: new Date().toISOString() });
  }
  return offers;
}

export async function searchBookingDemand(criteria, signal, { config = bookingDemandConfig(), fetchImpl = fetch } = {}) {
  if (!config) return unavailable("login", "preluarea tarifelor necesită activarea accesului API de partener.");
  const base = config.sandbox ? "https://demandapi-sandbox.booking.com/3.3" : "https://demandapi.booking.com/3.3";
  async function post(path, body) {
    const response = await fetchImpl(`${base}${path}`, { method: "POST", redirect: "error", cache: "no-store", signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}`, "X-Affiliate-Id": config.affiliateId }, body: JSON.stringify(body) });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const error = new Error("Booking Demand request failed");
      error.status = response.status;
      throw error;
    }
    const value = await response.json();
    if (value.errors?.length) throw new Error("Booking Demand response reported errors");
    return value;
  }
  try {
    const destinations = await post("/common/autocomplete", { query: criteria.destination, language: "ro", country: config.country, filters: { types: ["city"] } });
    if (!Array.isArray(destinations.data)) return unavailable("unreadable", "destinația nu a putut fi confirmată.");
    const [cityQuery, ...countryParts] = criteria.destination.split(",");
    const query = cityName(cityQuery);
    const countryQuery = normalize(countryParts.join(" "));
    const matches = destinations.data.filter(item => item.type === "city" && cityName(localized(item.name)) === query
      && (!countryQuery || normalize(item.location?.country) === countryQuery || normalize(localized(item.location?.country_name)) === countryQuery));
    if (matches.length !== 1) return unavailable("unreadable", "precizează orașul și țara pentru a identifica destinația corectă.");
    const city = matches[0].location?.city ?? Number(matches[0].id);
    if (!Number.isSafeInteger(city) || city === 0) return unavailable("unreadable", "identificatorul orașului nu a putut fi confirmat.");
    const search = await post("/accommodations/search", { city, booker: { country: config.country, platform: "desktop" }, checkin: criteria.start, checkout: criteria.end,
      guests: { number_of_adults: criteria.adults, number_of_rooms: 1 }, currency: "RON", extras: ["extra_charges", "products"], rows: 20, sort: { by: "price", direction: "ascending" } });
    if (!Array.isArray(search.data)) return unavailable("unreadable", "răspunsul de tarife nu a putut fi confirmat.");
    if (!search.data.length) return result([]);
    const ids = [...new Set(search.data.map(item => item.id))].filter(Number.isSafeInteger).slice(0,100);
    if (!ids.length) return unavailable("unreadable", "proprietățile din răspuns nu au putut fi identificate.");
    const details = await post("/accommodations/details", { accommodations: ids, languages: ["ro", "en-gb"], extras: ["photos"] });
    const offers = parseBookingDemandOffers(search, details, criteria);
    if (!offers?.length) return unavailable("unreadable", "nu am putut corela proprietățile cu prețurile totale pentru perioada selectată.");
    // Sandbox inventory must never be shown as live prices in the public application.
    return config.sandbox ? unavailable("unreadable", "conexiunea de test funcționează; tarifele live necesită activarea mediului de producție.") : result(offers);
  } catch (error) {
    if (signal.aborted) throw error;
    if (error.status === 401) return unavailable("login", "accesul API trebuie reconfigurat de administrator.");
    if (error.status === 403) return unavailable("blocked", "contul de partener nu are acces activ la căutarea de tarife.");
    if (error.status === 429) return unavailable("unreadable", "limita temporară de căutări a fost atinsă. Reîncearcă mai târziu.");
    return unavailable("unreadable", "serviciul oficial de căutare este indisponibil momentan.");
  }
}
