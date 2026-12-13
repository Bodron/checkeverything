import { flightsBundle, sources, type LiveSourceResult } from "@/lib/catalog-types";
import { airportCode, isTravelDate, normalizePlace, travelSearchSources, travelSourceUrl, travelToday } from "@/lib/travel-search";
import { searchGoogleFlights, searchTravelminit } from "@/scripts/live-travel-search.mjs";
import { searchTravelProvider } from "@/scripts/live-travel-providers.mjs";
import { searchKiwiMcp } from "@/scripts/kiwi-mcp-search.mjs";
import { searchBookingDemand } from "@/scripts/booking-demand-search.mjs";

import type { SearchEvent } from "@/lib/search-events";
import { queueFullResponse, searchQueue } from "@/lib/search-queue";
import { streamSearch } from "@/lib/search-stream";

export const runtime = "nodejs";
export const maxDuration = 90;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const source = travelSearchSources.find((id) => id === params.get("source"));
  const origin = params.get("origin")?.trim().slice(0, 100) ?? "";
  const destination = params.get("destination")?.trim().slice(0, 100) ?? "";
  const start = params.get("start") ?? "";
  const end = params.get("end") ?? "";
  const adults = Number(params.get("adults"));
  const flight = flightsBundle.sources.some(id => id === source);
  const validRoute = normalizePlace(destination) && (flight
    ? normalizePlace(origin) && (airportCode(origin) ?? normalizePlace(origin)) !== (airportCode(destination) ?? normalizePlace(destination))
    : !origin);

  if (!source || !validRoute || !isTravelDate(start) || start < travelToday.format(new Date())
    || (end ? !isTravelDate(end) || (flight ? end < start : end <= start) : !flight)
    || !Number.isInteger(adults) || adults < 1 || adults > 9) {
    return Response.json({ error: "Verifică destinația, datele și numărul de adulți." }, { status: 400 });
  }

  const criteria = { origin, destination, start, end, adults };
  if ((source === "skyscanner" || source === "vola") && (!airportCode(origin) || !airportCode(destination))) {
    return Response.json({ source, offers: [], checkedPages: 0, coverage: "partial", access: "unreadable", note: `${sources[source].name}: folosește un oraș recunoscut sau codul aeroportului, de exemplu IAS și FCO.` } satisfies LiveSourceResult, { headers: { "Cache-Control": "no-store" } });
  }
  if (request.signal.aborted) return new Response(null, { status: 499 });
  const releaseRequest = searchQueue.reserve();
  if (!releaseRequest) return queueFullResponse();

  const controller = new AbortController();
  let state: SearchEvent = { type: "queued" };
  let notify: ((event: SearchEvent) => void) | undefined;
  const result = searchQueue.schedule(source, "travel", controller.signal, async (): Promise<LiveSourceResult> => {
    state = { type: "started" };
    notify?.(state);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(source === "travelminit" ? 15_000 : 75_000)]);
    try {
      const url = travelSourceUrl(source, criteria);
      const found = source === "kiwi"
        ? await searchKiwiMcp(criteria, { origin: new URL(url).searchParams.get("from"), destination: new URL(url).searchParams.get("to") }, signal)
        : source === "booking" ? await searchBookingDemand(criteria, signal)
        : source === "googleflights"
        ? await searchGoogleFlights(criteria, url, { origin: airportCode(origin), destination: airportCode(destination) }, signal)
        : source === "travelminit" ? await searchTravelminit(criteria, url, signal)
        : await searchTravelProvider(source, criteria, url, signal);
      return { ...found, source } as LiveSourceResult;
    } catch (error) {
      if (controller.signal.aborted) throw error;
      const cause = signal.aborted ? "căutarea a depășit timpul disponibil." : "sursa nu a putut fi verificată acum.";
      return { source, offers: [], checkedPages: 0, coverage: "partial", access: "unreadable", note: sources[source].name + ": " + cause };
    }
  });

  function release() {
    controller.abort();
    releaseRequest!();
  }
  if (params.get("stream") === "1") {
    return streamSearch(request.signal, result, send => {
      notify = send;
      send(state);
      return () => { notify = undefined; };
    }, release);
  }

  request.signal.addEventListener("abort", release, { once: true });
  if (request.signal.aborted) release();
  try {
    return Response.json(await result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (controller.signal.aborted) return new Response(null, { status: 499 });
    throw error;
  } finally {
    request.signal.removeEventListener("abort", release);
    release();
  }
}
