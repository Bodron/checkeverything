import { auth } from "@/lib/auth";
import { ownedBundle, serializeBundle, bundleDb } from "@/lib/custom-bundles";
import { runCustomSearch } from "@/scripts/custom-store.mjs";
import { clothingRomania, electronicsRomania, foodDeliveryIasi, liveSiteBundles, marketplacesRomania, type LiveSourceResult, type Source } from "@/lib/catalog-types";
import { electronicsSearchUrl } from "@/lib/electronics-search";
import { searchElectronics } from "@/scripts/live-electronics-search.mjs";
import { clothingSearchUrl } from "@/lib/clothing-search";
import { marketplaceSearchUrl } from "@/lib/marketplace-search";
import { searchMarketplace } from "@/scripts/live-marketplace-search.mjs";
import { searchPublicFood } from "@/scripts/live-food-search.mjs";
import { searchFashionStore } from "@/scripts/live-fashion-search.mjs";
import { searchZara } from "@/scripts/live-zara-search.mjs";

import type { SearchEvent } from "@/lib/search-events";
import { queueFullResponse, searchQueue } from "@/lib/search-queue";
import { searchFailedMessage, streamSearch } from "@/lib/search-stream";

export const runtime = "nodejs";

type SearchJob = {
  controller: AbortController;
  clients: number;
  result: Promise<LiveSourceResult>;
  current: SearchEvent;
  listeners: Set<(event: SearchEvent) => void>;
};

const inFlight = new Map<string, SearchJob>();

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const bundleId = params.get("bundle") ?? foodDeliveryIasi.id;
  let bundle: { id: string; sources: readonly Source[] } | undefined = liveSiteBundles.find((entry) => entry.id === bundleId);
  let customDoc;
  if (bundleId.startsWith("custom-")) {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return Response.json({ error: "Conectează-te pentru a căuta în bundleul tău." }, { status: 401 });
    customDoc = await ownedBundle(bundleId, session.user.id);
    if (customDoc) {
      bundle = serializeBundle(customDoc);
      const minute = Math.floor(Date.now()/60_000);
      const usage = await bundleDb().collection<{_id:string;count:number;expiresAt:Date}>("bundleSearchLimits").findOneAndUpdate({_id:`${session.user.id}:${minute}`}, {$inc:{count:1},$set:{expiresAt:new Date(Date.now()+120000)}}, {upsert:true,returnDocument:"after"});
      if ((usage?.count ?? 0)>30) return Response.json({error:"Ai efectuat prea multe căutări. Reîncearcă într-un minut."},{status:429});
    }
    else return Response.json({ error: "Bundleul nu există." }, { status: 404 });
  }
  const source = bundle?.sources.find((id) => id === params.get("source"));
  const query = params.get("q")?.trim().slice(0, 100) ?? "";
  if (!bundle || !source || !query) {
    return Response.json({ error: "Alege un pachet, o sursă din el și un termen de căutare." }, { status: 400 });
  }
  if (request.signal.aborted) return new Response(null, { status: 499 });

  const releaseRequest = searchQueue.reserve();
  if (!releaseRequest) return queueFullResponse();

  const clothingSource = clothingRomania.sources.find((id) => id === source);
  const marketplaceSource = marketplacesRomania.sources.find((id) => id === source);
  const electronicsSource = electronicsRomania.sources.find((id) => id === source);
  const customStore = customDoc?.stores.find((store) => store.id === source && !store.integrated);
  const key = JSON.stringify([bundle.id, source, query.toLocaleLowerCase("ro")]);
  let job = inFlight.get(key);
  if (!job || job.controller.signal.aborted) {
    const controller = new AbortController();
    const listeners = new Set<(event: SearchEvent) => void>();
    let latest: LiveSourceResult | undefined;
    function publish(event: SearchEvent) {
      created.current = event;
      for (const listener of listeners) listener(event);
    }
    function progress(value: Omit<LiveSourceResult, "source">) {
      if (controller.signal.aborted) return;
      latest = { ...value, source: source! };
      publish({ type: "progress", result: latest });
    }
    const result = searchQueue.schedule(source, customStore ? "custom" : "live", controller.signal, async () => {
      publish({ type: "started" });
      const timeout = customStore ? 120_000 : clothingSource || marketplaceSource || electronicsSource ? 900_000 : 18_000;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
      let search: Promise<Omit<LiveSourceResult, "source">>;
      if (customStore) {
        const documentId = customDoc!._id;
        search = runCustomSearch(customStore, query, signal, progress).then(async (value) => {
          await bundleDb().collection("userBundles").updateOne({_id:documentId}, {$set:{"stores.$[store].status":value.access ? "Necesită integrare" : value.offers.length ? "Disponibil" : "Niciun produs pentru această căutare", "stores.$[store].note":value.note,"stores.$[store].formSearch":value.formSearch ?? false, ...(value.method ? {"stores.$[store].method":value.method,"stores.$[store].template":value.template} : {})}}, {arrayFilters:[{"store.id":source}]});
          return value as Omit<LiveSourceResult,"source">;
        });
      } else switch (source) {
        case "emag":
        case "altex":
        case "flanco":
        case "evomag":
        case "pcgarage":
          search = searchElectronics(source, query, electronicsSearchUrl(source, query), signal, progress);
          break;
        case "olx":
        case "autovit":
        case "lajumate":
        case "facebook":
          search = searchMarketplace(source, query, marketplaceSearchUrl(source, query), signal, progress);
          break;
        case "bershka":
        case "hm":
        case "massimodutti":
          search = searchFashionStore(source, clothingSearchUrl(source, query), signal, progress);
          break;
        case "zara":
          search = searchZara(query, signal, progress);
          break;
        default:
          search = searchPublicFood(source, query, signal);
      }
      return search;
    }).then(result => ({ ...result, source, ...(result.coverage === "collecting" ? { coverage: "partial" as const } : {}) }))
      .catch(error => {
        if (latest) return { ...latest, coverage: "partial" as const };
        throw error;
      })
      .finally(() => {
        if (inFlight.get(key) === created) inFlight.delete(key);
      });
    const created: SearchJob = { controller, clients: 0, result, listeners, current: { type: "queued" } };
    inFlight.set(key, created);
    job = created;
  }

  const activeJob = job;
  activeJob.clients++;
  let released = false;
  function release() {
    if (released) return;
    released = true;
    releaseRequest!();
    if (--activeJob.clients === 0) activeJob.controller.abort();
  }

  if (params.get("stream") === "1") {
    return streamSearch(request.signal, activeJob.result, send => {
      activeJob.listeners.add(send);
      send(activeJob.current);
      return () => activeJob.listeners.delete(send);
    }, release);
  }

  request.signal.addEventListener("abort", release, { once: true });
  if (request.signal.aborted) release();
  try {
    return Response.json(await activeJob.result);
  } catch {
    return Response.json({ error: searchFailedMessage }, { status: 503 });
  } finally {
    request.signal.removeEventListener("abort", release);
    release();
  }
}
