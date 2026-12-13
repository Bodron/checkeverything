"use client";

import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import { ArrowDownUp, ArrowUpRight, LoaderCircle, Square } from "lucide-react";
import { SourceLogo } from "@/components/source-logo";
import { AutoLoadMore } from "@/components/auto-load-more";
import { FavoritesProvider } from "@/components/favorites";
import { OfferCard, prices } from "@/components/offer-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { flightsBundle, sources, staysBundle, type LiveSourceResult } from "@/lib/catalog-types";
import { readSearchEvents } from "@/lib/search-events";
import { travelSourceUrl, travelToday, type TravelCriteria, type TravelSource } from "@/lib/travel-search";

const pageSize = 12;
const offerCount = (count: number) => `${count} ${count === 1 ? "ofertă" : "oferte"}`;
type SourceState = { response?: LiveSourceResult; failed?: string; queued?: boolean };
type TravelSearch = { criteria: TravelCriteria; results: Partial<Record<TravelSource, SourceState>> };
const accessMessages = {
  blocked: "Site-ul a restricționat accesul automat.",
  verification: "Site-ul cere verificare în browser.",
  login: "Site-ul cere autentificare.",
  unreadable: "Tarifele nu au putut fi confirmate.",
};

export function TravelResults({ destination, origin, sectionRef, accountId }: { destination: string; origin?: string; sectionRef: Ref<HTMLElement>; accountId?: string }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [adults, setAdults] = useState(origin ? 1 : 2);
  const [order, setOrder] = useState("asc");
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(pageSize);
  const [search, setSearch] = useState<TravelSearch>();
  const request = useRef<AbortController>(null);
  useEffect(() => () => request.current?.abort(), []);

  const bundle = origin ? flightsBundle : staysBundle;
  const today = travelToday.format(new Date());
  const invalidOrder = Boolean(start && end && (origin ? end < start : end <= start));
  const settled = bundle.sources.filter(id => search?.results[id]?.response || search?.results[id]?.failed).length;
  const pending = Boolean(search && settled < bundle.sources.length);
  const allOffers = bundle.sources.flatMap(id => search?.results[id]?.response?.offers ?? []);
  const offers = allOffers.filter(offer => filter === "all" || offer.source === filter)
    .sort((a, b) => (a.currency ?? "RON").localeCompare(b.currency ?? "RON") || (order === "asc" ? a.priceBani - b.priceBani : b.priceBani - a.priceBani) || a.name.localeCompare(b.name, "ro"));
  const criteria = search?.criteria ?? { destination, origin: origin ?? "", start, end, adults };
  const totalLabel = origin ? (criteria.end ? "Preț dus-întors pentru toți pasagerii" : "Preț total pentru toți pasagerii") : "Preț total pentru sejur";

  function clearSearch() {
    request.current?.abort();
    setSearch(undefined);
  }

  function stopSearch() {
    request.current?.abort();
    setSearch(previous => previous && ({ ...previous, results: Object.fromEntries(bundle.sources.map(id => [id, previous.results[id]?.response || previous.results[id]?.failed ? previous.results[id] : { failed: "Căutare oprită. Reîncearcă pentru această sursă." }])) }));
  }

  async function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!start || (!origin && !end) || invalidOrder || start < today) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const criteria = { destination, origin: origin ?? "", start, end, adults };
    setSearch({ criteria, results: {} });
    setLimit(pageSize);
    setFilter("all");
    await Promise.all(bundle.sources.map(async source => {
      const params = new URLSearchParams({ ...criteria, adults: String(adults), source, stream: "1" });
      function update(next: SourceState) {
        if (!controller.signal.aborted) setSearch(previous => previous && ({ ...previous, results: { ...previous.results, [source]: next } }));
      }
      let state: SourceState;
      try {
        const http = await fetch(`/api/travel-search?${params}`, { signal: controller.signal });
        if (!http.ok) {
          const error = await http.json().catch(() => null);
          throw new Error(error?.error ?? "Conexiunea cu sursa a eșuat. Reîncearcă.");
        }
        let response: LiveSourceResult | undefined;
        if (http.body && http.headers.get("content-type")?.includes("application/x-ndjson")) {
          for await (const frame of readSearchEvents(http.body)) {
            if (frame.type === "queued" || frame.type === "started") update({ queued: frame.type === "queued" });
            else if (frame.type === "error") throw new Error(frame.error);
            else if (frame.type === "result") {
              response = frame.result;
              break;
            }
          }
        } else {
          response = await http.json();
        }
        if (response?.source !== source || !Array.isArray(response.offers)) throw new Error("Răspuns invalid de la sursă.");
        state = { response };
      } catch (error) {
        state = { failed: error instanceof Error ? error.message : "Conexiunea cu sursa a eșuat." };
      }
      update(state);
    }));
  }

  return <section ref={sectionRef} className={origin ? "results travel-results travel-flight-offers" : "results travel-results"} aria-labelledby="travel-title">
    <h2 id="travel-title">{origin ? <>Zboruri din <span>{origin}</span> către <span>{destination}</span></> : <>Cazări în <span>{destination}</span></>}</h2>
    <form className="travel-criteria" onSubmit={compare}>
      <label>{origin ? "Plecare" : "Check-in"}<Input type="date" min={today} value={start} onChange={(event) => { setStart(event.target.value); clearSearch(); }} required /></label>
      <label>{origin ? "Întoarcere (opțional)" : "Check-out"}<Input type="date" min={start || today} value={end} onChange={(event) => { setEnd(event.target.value); clearSearch(); }} required={!origin} /></label>
      <label>Adulți
        <select aria-label="Adulți" value={adults} onChange={(event) => { setAdults(Number(event.target.value)); clearSearch(); }}>
          {Array.from({ length: 9 }, (_, index) => <option key={index + 1}>{index + 1}</option>)}
        </select>
      </label>
      <Button type="submit" className="travel-submit" disabled={pending || invalidOrder}>Compară prețuri</Button>
    </form>
    {!search && <p className="travel-source-status">Alege perioada și numărul de adulți. Căutăm pe toate cele {bundle.sources.length} site-uri.</p>}
    {invalidOrder && <p className="travel-error" role="status">Verifică ordinea datelor.</p>}
    <div className="travel-sources" aria-label="Site-uri și prețuri">
      {bundle.sources.map(id => {
        const state = search?.results[id];
        const response = state?.response;
        const sourceOffers = response?.offers ?? [];
        const minimums = new Map<string, number>();
        for (const offer of sourceOffers) {
          const currency = offer.currency ?? "RON";
          minimums.set(currency, Math.min(minimums.get(currency) ?? Infinity, offer.priceBani));
        }
        const minimum = [...minimums].map(([currency, price]) => `${prices.format(price / 100)} ${currency === "RON" ? "lei" : currency}`).join(" / ");
        const status = !search ? "Așteaptă perioada de călătorie"
          : state?.queued ? "În coadă. Căutarea va porni automat."
          : !state || (!state.response && !state.failed) ? "Se caută tarife…"
          : state.failed ? state.failed : response?.access ? response.note ?? accessMessages[response.access]
          : sourceOffers.length ? `${offerCount(sourceOffers.length)} · de la ${minimum}` : "Nicio ofertă pentru datele selectate";
        const canLink = Boolean(start && (origin || end) && !invalidOrder && start >= today);
        return <article className="travel-source-card" key={id}>
          <div className="travel-source-heading"><SourceLogo source={id} name={sources[id].name} /><strong>{sources[id].name}</strong></div>
          <p role={search ? "status" : undefined}>{status}</p>
          {sourceOffers.length > 0 && <small>{totalLabel}</small>}
          {canLink && <a href={travelSourceUrl(id, criteria)} target="_blank" rel="noopener noreferrer">Vezi căutarea pe site<ArrowUpRight size={14} aria-hidden="true" /></a>}
        </article>;
      })}
    </div>
    {pending && <div className="results-summary travel-progress">
      <p role="status"><LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> {settled} din {bundle.sources.length} site-uri verificate. Rezultatele apar pe măsură ce sunt găsite.</p>
      <Button type="button" variant="ghost" size="sm" className="h-7 rounded-full text-muted-foreground" aria-label="Oprește căutarea" onClick={stopSearch}>
        <Square aria-hidden="true" className="size-2.5 fill-current" /> Oprește
      </Button>
    </div>}
    {search && !pending && allOffers.length === 0 && <p role="status">Nu am găsit tarife confirmate. Verifică mai sus rezultatul fiecărui site.</p>}
    {allOffers.length > 0 && <>
      <div className="travel-offer-summary">
        <p role="status">{offerCount(offers.length)} · {totalLabel}</p>
        <div className="travel-result-filters">
          <Select value={filter} onValueChange={value => { setFilter(value); setLimit(pageSize); }}>
            <SelectTrigger aria-label="Filtrează după site"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">Toate site-urile</SelectItem>{bundle.sources.map(id => <SelectItem key={id} value={id}>{sources[id].name}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={order} onValueChange={value => { setOrder(value); setLimit(pageSize); }}>
            <SelectTrigger className="sort-control" aria-label="Sortează după preț">
              <span className="flex items-center gap-2"><ArrowDownUp size={16} aria-hidden="true" /><SelectValue /></span>
            </SelectTrigger>
            <SelectContent align="end"><SelectItem value="asc">Preț crescător</SelectItem><SelectItem value="desc">Preț descrescător</SelectItem></SelectContent>
          </Select>
        </div>
      </div>
      {new Set(offers.map(offer => offer.currency ?? "RON")).size > 1 && <p className="travel-source-status">Ofertele sunt grupate după monedă și sortate după preț în aceeași monedă.</p>}
      {offers.length === 0 && <p role="status">Nu sunt oferte de pe site-ul selectat.</p>}
      <FavoritesProvider key={accountId ?? "guest"} accountId={accountId}>
        <div className="offers-grid">{offers.slice(0, limit).map(offer => <OfferCard key={offer.id} offer={offer} sourceName={sources[offer.source as TravelSource].name} />)}</div>
      </FavoritesProvider>
      <AutoLoadMore limit={limit} total={offers.length} pageSize={pageSize} setLimit={setLimit} />
    </>}
    {search && <p className="travel-source-status">Afișăm tarifele confirmate pentru perioada și numărul de adulți selectate. Rezultatele pot acoperi doar o parte din ofertele fiecărui site. Prețul final se confirmă înainte de rezervare.</p>}
  </section>;
}
