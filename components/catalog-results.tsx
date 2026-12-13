"use client";

import { useEffect, useRef, useState, type Ref } from "react";
import { LoaderCircle } from "lucide-react";
import { FavoritesProvider } from "@/components/favorites";
import { OfferCard } from "@/components/offer-card";
import { SourceLogo } from "@/components/source-logo";
import { Button } from "@/components/ui/button";
import type { CatalogOrder, CatalogPage } from "@/lib/catalog-index";
import { sources, type Offer, type Source } from "@/lib/catalog-types";

type ResultState = { page?: CatalogPage; more?: Offer[]; next?: string | null; error?: string; loadingMore?: boolean };
const dateFormat = new Intl.DateTimeFormat("ro-RO", { dateStyle: "medium", timeZone: "Europe/Bucharest" });

async function readPage(params: URLSearchParams, signal: AbortSignal) {
  const response = await fetch("/api/catalog-search?" + params, { signal });
  if (!response.ok) throw new Error("Catalogul este indisponibil momentan.");
  return await response.json() as CatalogPage;
}

export function CatalogResults({ bundle, query, accountId, sectionRef, onLive }: {
  bundle: string; query: string; accountId?: string; sectionRef: Ref<HTMLElement>; onLive: () => void;
}) {
  const [source, setSource] = useState<Source | "all">("all");
  const [order, setOrder] = useState<CatalogOrder>("asc");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ResultState>({});
  const request = useRef<AbortController>(null);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const params = new URLSearchParams({ bundle, q: query, source, order });
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      void readPage(params, controller.signal).then(page => {
        if (!controller.signal.aborted) setState({ page, next: page.next });
      }).catch(() => {
        if (!controller.signal.aborted) setState({ error: "Catalogul este indisponibil momentan." });
      });
    });
    return () => controller.abort();
  }, [bundle, query, source, order, attempt]);

  async function loadMore() {
    const controller = request.current;
    const after = state.next;
    if (!controller || !after || state.loadingMore) return;
    setState(previous => ({ ...previous, loadingMore: true, error: undefined }));
    try {
      const page = await readPage(new URLSearchParams({ bundle, q: query, source, order, after }), controller.signal);
      if (!controller.signal.aborted) {
        setState(previous => ({ ...previous, more: [...(previous.more ?? []), ...page.offers], next: page.next, loadingMore: false }));
      }
    } catch {
      if (!controller.signal.aborted) setState(previous => ({ ...previous, loadingMore: false, error: "Nu am putut încărca următoarele oferte." }));
    }
  }

  const offers = [...(state.page?.offers ?? []), ...(state.more ?? [])];
  const indexed = state.page?.sources.filter(entry => entry.count > 0) ?? [];

  function resetPage() {
    request.current?.abort();
    setState(previous => ({ page: previous.page && { ...previous.page, offers: [] }, loadingMore: true }));
  }

  return <section ref={sectionRef} className="results" aria-labelledby="results-title">
    <div className="results-heading">
      <div>
        <h2 id="results-title">Rezultate pentru <span>„{query}”</span></h2>
        <div className="results-summary"><p aria-live="polite">
          {state.page && (offers.length ? offers.length + " oferte afișate din catalog" : "Căutare în catalog")}
        </p></div>
      </div>
      <Button type="button" variant="outline" onClick={onLive}>Verifică live</Button>
    </div>

    {indexed.length > 0 && <div className="source-filters" aria-label="Filtrează după site">
      <Button variant="secondary" aria-pressed={source === "all"} onClick={() => {
        if (source !== "all") { resetPage(); setSource("all"); }
      }}>Toate sursele</Button>
      {indexed.map(entry => <Button key={entry.source} variant="secondary" aria-pressed={source === entry.source} onClick={() => {
        if (source !== entry.source) { resetPage(); setSource(entry.source); }
      }}>
        <SourceLogo source={entry.source} name={sources[entry.source as keyof typeof sources].name} />
        {sources[entry.source as keyof typeof sources].name}
      </Button>)}
      <label>Sortează după preț <select className="sort-control" value={order} onChange={event => {
        resetPage();
        setOrder(event.target.value === "desc" ? "desc" : "asc");
      }}>
        <option value="asc">Preț crescător</option>
        <option value="desc">Preț descrescător</option>
      </select></label>
    </div>}

    {state.error && <div className="list-status">
      <p role="alert">{state.error}</p>
      {!state.page && <Button variant="outline" onClick={() => { setState({}); setAttempt(value => value + 1); }}>Încearcă din nou</Button>}
    </div>}
    {!state.error && (!state.page || (!offers.length && state.loadingMore)) &&
      <div role="status" className="list-status"><LoaderCircle aria-hidden="true" className="animate-spin" /> Se caută în catalog…</div>}
    {state.page && !state.loadingMore && !offers.length && <div className="list-status">
      {indexed.length ? "Nu am găsit oferte în catalog pentru acest termen." : "Catalogul acestui bundle este încă gol. Poți folosi verificarea live."}
    </div>}
    {offers.length > 0 && <>
      <FavoritesProvider key={accountId ?? "guest"} accountId={accountId}>
        <div className="offers-grid">{offers.map(offer => <OfferCard key={offer.source + ":" + offer.id}
          offer={offer} sourceName={sources[offer.source as keyof typeof sources].name} />)}</div>
      </FavoritesProvider>
      {state.next && <div className="load-more"><Button variant="outline" onClick={loadMore} disabled={state.loadingMore}>
        {state.loadingMore ? "Se încarcă…" : "Arată mai multe"}
      </Button></div>}
    </>}
    {state.page && <footer className="source-status live-source-status" aria-label="Acoperirea catalogului">
      <ul>{state.page.sources.map(entry => <li key={entry.source}>
        <strong>{sources[entry.source as keyof typeof sources].name}</strong>
        <span>{entry.count ? entry.count.toLocaleString("ro-RO") + " oferte în catalog" : "Catalog indisponibil pentru acest site"}</span>
        {entry.updatedAt && Number.isFinite(Date.parse(entry.updatedAt)) && <span>Actualizat {dateFormat.format(new Date(entry.updatedAt))}</span>}
      </li>)}</ul>
    </footer>}
  </section>;
}
