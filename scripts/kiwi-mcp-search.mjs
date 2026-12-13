import { createHash } from "node:crypto";
import { createTravelMcpClient, TravelMcpError } from "./travel-mcp-client.mjs";

const endpoint = "https://mcp.kiwi.com";
const result = offers => ({ offers, checkedPages: 1, coverage: "partial" });
const unavailable = note => ({ ...result([]), checkedPages: 0, access: "unreadable", note: `Kiwi.com: ${note}` });
const cityAirports = { BUH: ["OTP", "BBU"], ROM: ["FCO", "CIA"], PAR: ["CDG", "ORY", "BVA"], MIL: ["MXP", "LIN", "BGY"], LON: ["LHR", "LGW", "LTN", "STN", "LCY", "SEN"] };
const date = value => value.split("-").reverse().join("/");
const clean = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const isTimestamp = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value));
const placeMatches = (actual, expected) => /^[A-Z]{3}$/.test(expected ?? "") ? (cityAirports[expected] ?? [expected]).includes(actual) : Boolean(actual);

export function kiwiSearchArguments(criteria, places = {}) {
  return { flyFrom: places.origin ?? criteria.origin, flyTo: places.destination ?? criteria.destination,
    departureDate: date(criteria.start), departureDateFlexDays: 0, ...(criteria.end ? { returnDate: date(criteria.end), returnDateFlexDays: 0 } : {}),
    adults: criteria.adults, children: 0, infants: 0, cabinClass: "M", currency: "RON", locale: "en", sort: "price" };
}

export function parseKiwiMcpOffers(data, criteria, places = {}) {
  if (!data || data.error || !Array.isArray(data.itineraries) || !/^[A-Z]{3}$/.test(data.currency ?? "")
    || data.passengers?.adults !== criteria.adults || data.passengers?.children !== 0 || data.passengers?.infants !== 0) return null;
  const offers = new Map();
  for (const itinerary of data.itineraries) {
    const outbound = itinerary.outbound;
    const inbound = itinerary.inbound;
    if (!outbound || !isTimestamp(outbound.departureTime) || !isTimestamp(outbound.arrivalTime) || !outbound.departureTime.startsWith(criteria.start)
      || !placeMatches(outbound.from, places.origin) || !placeMatches(outbound.to, places.destination)
      || (criteria.end ? itinerary.tripType !== "return" || !inbound || !isTimestamp(inbound.departureTime) || !isTimestamp(inbound.arrivalTime)
        || !inbound.departureTime.startsWith(criteria.end) || !placeMatches(inbound.from, places.destination) || !placeMatches(inbound.to, places.origin)
        : itinerary.tripType !== "oneway" || Boolean(inbound))) continue;
    const priceBani = typeof itinerary.price === "number" ? Math.round(itinerary.price * 100) : 0;
    if (!Number.isSafeInteger(priceBani) || priceBani <= 0 || !URL.canParse(itinerary.bookingUrl ?? "")) continue;
    const url = new URL(itinerary.bookingUrl);
    if (url.protocol !== "https:" || !["kiwi.com", "www.kiwi.com"].includes(url.hostname)) continue;
    const legs = [outbound, ...(inbound ? [inbound] : [])];
    const carriers = [...new Set(legs.flatMap(leg => (leg.segments ?? []).map(segment => clean(segment.carrierName) || clean(segment.carrier))).filter(Boolean))].join(", ");
    const location = legs.map((leg, index) => {
      const duration = Number.isFinite(leg.durationSeconds) && leg.durationSeconds > 0 ? ` · ${Math.floor(leg.durationSeconds / 3600)}h ${Math.round(leg.durationSeconds % 3600 / 60)}m` : "";
      const stops = Number.isInteger(leg.stops) && leg.stops >= 0 ? ` · ${leg.stops === 0 ? "direct" : leg.stops === 1 ? "1 escală" : `${leg.stops} escale`}` : "";
      return `${index ? "Retur " : ""}${leg.departureTime.slice(0,10)} ${leg.departureTime.slice(11,16)} → ${leg.arrivalTime.slice(0,10) === leg.departureTime.slice(0,10) ? leg.arrivalTime.slice(11,16) : leg.arrivalTime.replace("T", " ").slice(0,16)}${duration}${stops}`;
    }).join(" · ");
    const id = createHash("sha256").update(JSON.stringify(["kiwi", criteria.start, criteria.end, criteria.adults, itinerary.id ?? legs])).digest("hex").slice(0,24);
    offers.set(id, { id, source: "kiwi", restaurant: "Kiwi.com", name: `${carriers || "Zbor"} · ${outbound.from} → ${outbound.to}`,
      category: "Zboruri", priceBani, currency: data.currency, url: url.href, image: null,
      location: `${location} · total pentru ${criteria.adults} ${criteria.adults === 1 ? "adult" : "adulți"}`, updatedAt: new Date().toISOString() });
  }
  return [...offers.values()];
}

function checkSearchSchema(tool, args) {
  if (!tool || tool.annotations?.readOnlyHint !== true) throw new TravelMcpError("Instrumentul de căutare Kiwi nu este disponibil.");
  const schema = tool.inputSchema;
  if (!schema?.properties || (schema.required ?? []).some(key => !(key in args))) throw new TravelMcpError("Schema căutării Kiwi s-a schimbat.");
  for (const [key, value] of Object.entries(args)) {
    const field = schema.properties[key];
    const choices = field?.anyOf ?? (field ? [field] : []);
    if (!choices.some(option => (option.type === "string" && typeof value === "string" && (!option.maxLength || value.length <= option.maxLength) && (!option.minLength || value.length >= option.minLength) && (!option.enum || option.enum.includes(value)))
      || (option.type === "integer" && Number.isInteger(value) && value >= (option.minimum ?? option.ge ?? -Infinity) && value <= (option.maximum ?? option.le ?? Infinity)))) {
      throw new TravelMcpError("Argumentele nu corespund schemei curente Kiwi.");
    }
  }
}

export async function searchKiwiMcp(criteria, places, signal, { fetchImpl = fetch } = {}) {
  try {
    const client = createTravelMcpClient(endpoint, signal, { fetchImpl });
    await client.initialize();
    const tools = await client.tools();
    const args = kiwiSearchArguments(criteria, places);
    checkSearchSchema(tools.find(tool => tool.name === "search-flight"), args);
    const response = await client.call("search-flight", args);
    if (response?.isError) return unavailable("serviciul de căutare nu a putut confirma tarifele. Reîncearcă mai târziu.");
    let data = response?.structuredContent;
    if (!data) for (const block of response?.content ?? []) {
      if (block.type !== "text") continue;
      try { data = JSON.parse(block.text); break; } catch { /* Non-JSON display text is not structured pricing data. */ }
    }
    const offers = parseKiwiMcpOffers(data, criteria, places);
    if (offers === null || (data.itineraries.length > 0 && offers.length === 0)) return unavailable("nu am putut confirma ruta, datele, pasagerii și tarifele din răspuns.");
    return result(offers);
  } catch (error) {
    if (signal.aborted) throw error;
    return unavailable(error?.status === 429 ? "limita temporară de căutări a fost atinsă. Reîncearcă mai târziu." : "serviciul oficial de căutare este indisponibil momentan.");
  }
}
