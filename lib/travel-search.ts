import { flightsBundle, sources, staysBundle } from "./catalog-types";

export const travelSearchSources = [...staysBundle.sources, ...flightsBundle.sources] as const;

export type TravelCriteria = {
  destination: string;
  origin: string;
  start: string;
  end: string;
  adults: number;
};

export type TravelSource = (typeof travelSearchSources)[number];

export function travelSourceUrl(source: TravelSource, criteria: TravelCriteria): string {
  if (source === "travelminit") return travelminitSearchUrl(criteria) ?? sources.travelminit.url;
  if (source === "googleflights") return googleFlightSearchUrl(criteria);
  const { destination, origin, start, end, adults } = criteria;
  if (source === "booking") {
    const url = new URL("https://www.booking.com/searchresults.ro.html");
    url.search = new URLSearchParams({ ss: destination, sb: "1", checkin: start, checkout: end, group_adults: String(adults), no_rooms: "1", group_children: "0", selected_currency: "RON" }).toString();
    return url.href;
  }
  if (source === "airbnb") {
    const url = new URL(`https://www.airbnb.com.ro/s/${encodeURIComponent(destination)}/homes`);
    url.search = new URLSearchParams({ checkin: start, checkout: end, adults: String(adults), currency: "RON" }).toString();
    return url.href;
  }
  if (source === "skyscanner") {
    const from = airportCode(origin)?.toLowerCase();
    const to = airportCode(destination)?.toLowerCase();
    if (from && to) {
      const date = (value: string) => value.slice(2).replaceAll("-", "");
      const url = new URL(`https://www.skyscanner.ro/transport/flights/${from}/${to}/${date(start)}/${end ? `${date(end)}/` : ""}`);
      url.search = new URLSearchParams({ adults: String(adults), adultsv2: String(adults), cabinclass: "economy", rtn: end ? "1" : "0", currency: "RON" }).toString();
      return url.href;
    }
  }
  if (source === "kiwi") {
    // A city search includes every airport in Bucharest. Preserve explicit OTP/BBU searches.
    const place = (value: string) => ["bucuresti", "bucharest"].includes(normalizePlace(value)) ? "BUH" : airportCode(value) ?? value;
    const url = new URL("https://www.kiwi.com/deep");
    url.search = new URLSearchParams({ from: place(origin), to: place(destination), departure: start, adults: String(adults), currency: "RON", lang: "en" }).toString();
    if (end) url.searchParams.set("return", end);
    return url.href;
  }
  if (source === "vola") {
    const location = (place: string) => {
      const code = airportCode(place);
      return code ? `${["ROM", "MIL", "PAR", "LON"].includes(code) ? "CITY" : "AIRPORT"}:${code}` : place;
    };
    const url = new URL("https://www.vola.ro/search_results");
    url.search = new URLSearchParams({ from: location(origin), to: location(destination), dd: start, ad: String(adults), cc: "ECONOMY" }).toString();
    if (end) url.searchParams.set("rd", end);
    else url.searchParams.set("ow", "1");
    return url.href;
  }
  return sources[source].url;
}

export const travelToday = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Bucharest", year: "numeric", month: "2-digit", day: "2-digit",
});

const airportAliases = new Map(Object.entries({
  iasi: "IAS", bucuresti: "OTP", cluj: "CLJ", "cluj napoca": "CLJ", timisoara: "TSR",
  sibiu: "SBZ", suceava: "SCV", bacau: "BCM", brasov: "GHV", oradea: "OMR", craiova: "CRA",
  paris: "PAR", londra: "LON", london: "LON", roma: "ROM", rome: "ROM", milano: "MIL", milan: "MIL",
  barcelona: "BCN", madrid: "MAD", viena: "VIE", vienna: "VIE", berlin: "BER", amsterdam: "AMS",
  bucharest: "OTP", frankfurt: "FRA", munchen: "MUC", munich: "MUC", bruxelles: "BRU", brussels: "BRU",
  budapesta: "BUD", budapest: "BUD", praga: "PRG", prague: "PRG", atena: "ATH", athens: "ATH",
  lisabona: "LIS", lisbon: "LIS", dublin: "DUB", istanbul: "IST", zurich: "ZRH", malaga: "AGP",
  napoli: "NAP", naples: "NAP", valencia: "VLC", venetia: "VCE", venice: "VCE", bologna: "BLQ",
}));

export function normalizePlace(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function airportCode(value: string) {
  const clean = normalizePlace(value);
  return airportAliases.get(clean) ?? (/^[a-z]{3}$/.test(clean) ? clean.toUpperCase() : undefined);
}

export function travelminitSearchUrl({ destination, start, end, adults }: TravelCriteria) {
  const slug = normalizePlace(destination.replace(/,\s*rom[aâ]nia$/i, "")).replaceAll(" ", "-");
  if (!slug) return null;
  const url = new URL(`/${encodeURIComponent(slug)}`, sources.travelminit.url);
  url.search = new URLSearchParams({
    checkin: start, checkout: end, adults: String(adults), sort: "CheapestPerPersonPerNightRate", sortdir: "asc",
  }).toString();
  return url.href;
}

export function googleFlightSearchUrl({ origin, destination, start, end }: TravelCriteria) {
  const url = new URL(sources.googleflights.url);
  url.searchParams.set("hl", "en");
  url.searchParams.set("q", `flights from ${airportCode(origin) ?? origin} to ${airportCode(destination) ?? destination} on ${start}${end ? ` returning ${end}` : " one way"}`);
  return url.href;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export function isTravelDate(date: string) {
  return isoDate.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}
