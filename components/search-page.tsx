"use client";

import { SourceLogo } from "@/components/source-logo";
import { AutoLoadMore } from "@/components/auto-load-more";
import { FavoritesProvider } from "@/components/favorites";
import { BundleManager } from "@/components/bundle-manager";
import { CatalogResults } from "@/components/catalog-results";
import { OfferCard, conditionLabels } from "@/components/offer-card";
import { DiscoveryGlass } from "@/components/discovery-glass";
import OptionWheel from "@/components/react-bits/OptionWheel";
import { createContext, useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog } from "radix-ui";
import {
  ArrowDownUp, ArrowUpRight, CircleAlert, Layers3,
  LoaderCircle, Search, Square, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { authClient } from "@/lib/auth-client";
import type { CustomBundle } from "@/lib/custom-bundles";
import { readSearchEvents } from "@/lib/search-events";
import { AccountControls } from "@/components/account-controls";
import { TravelResults } from "@/components/travel-results";
import { clothingSearchUrl } from "@/lib/clothing-search";
import { marketplaceSearchUrl } from "@/lib/marketplace-search";
import { electronicsSearchUrl } from "@/lib/electronics-search";
import { groupElectronicsOffers } from "@/lib/electronics-grouping";
import { clothingRomania, electronicsRomania, flightsBundle, foodDeliveryIasi, liveSiteBundles, marketplacesRomania, siteBundles, staysBundle, sources as builtinSources, type LiveSourceResult, type Source } from "@/lib/catalog-types";

type SourceInfo = { name: string; url: string; logoUrl?: string };
const SourcesContext = createContext<Partial<Record<Source, SourceInfo>>>(builtinSources);
type SourceState =
  | { status: "loading"; result?: LiveSourceResult; queued?: boolean }
  | { status: "done"; result: LiveSourceResult }
  | { status: "failed"; message: string };

const pageSize = 12;

const accessMessages = {
  login: "Site-ul cere autentificare.",
  verification: "Site-ul cere verificare în browser.",
  blocked: "Site-ul a restricționat accesul automat.",
  unreadable: "Rezultatele nu au putut fi citite.",
} satisfies Record<NonNullable<LiveSourceResult["access"]>, string>;

function SourceMark({ source }: { source: Source }) {
  const sources = useContext(SourcesContext);
  return <span aria-hidden="true" className="provider-mark">
    <SourceLogo source={source} name={sources[source]?.name ?? "Magazin"} url={sources[source]?.url} logoUrl={sources[source]?.logoUrl} />
  </span>;
}

export function SearchPage() {
  const { data: session } = authClient.useSession();
  const accountId = session?.user.id;
  const [bundleAttempt, setBundleAttempt] = useState(0);
  const [savedBundles, setSavedBundles] = useState<{ owner: string; attempt: number; bundles: CustomBundle[] | null }>();
  const [bundlesOpen, setBundlesOpen] = useState(false);
  const [bundlesBusy, setBundlesBusy] = useState(false);
  const bundleList = savedBundles && savedBundles.owner === accountId && savedBundles.attempt === bundleAttempt ? savedBundles.bundles : undefined;
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    async function loadBundles(owner: string) {
      try {
        const response = await fetch("/api/bundles", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Bundleurile nu au putut fi încărcate.");
        const { bundles }: { bundles: CustomBundle[] } = await response.json();
        if (!controller.signal.aborted) setSavedBundles({ owner, attempt: bundleAttempt, bundles });
      } catch {
        if (!controller.signal.aborted) setSavedBundles({ owner, attempt: bundleAttempt, bundles: null });
      }
    }

    void loadBundles(accountId);
    return () => controller.abort();
  }, [accountId, bundleAttempt]);
  const availableBundles = [...siteBundles, ...(bundleList ?? [])];
  const [bundleId, setBundleId] = useState<string>(foodDeliveryIasi.id);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [showLive, setShowLive] = useState(false);
  const [origin, setOrigin] = useState("");
  const [searchedOrigin, setSearchedOrigin] = useState("");
  const [source, setSource] = useState<Source | "all">("all");
  const [order, setOrder] = useState<"asc" | "desc">("asc");
  const [limit, setLimit] = useState(pageSize);
  const [condition, setCondition] = useState("all");
  const [groupProducts, setGroupProducts] = useState(true);
  const [searches, setSearches] = useState<Partial<Record<Source, SourceState>>>({});
  const currentRequest = useRef<AbortController | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultsSection = useRef<HTMLElement>(null);
  const scrollToResults = useRef(false);
  const activeBundle = availableBundles.find(item => item.id === bundleId) ?? foodDeliveryIasi;
  const sources: Record<Source, SourceInfo> = {
    ...builtinSources,
    ...("stores" in activeBundle ? Object.fromEntries(activeBundle.stores.map(store => [store.id, store])) : {}),
  };
  const sourceIds = activeBundle.sources;
  const isFlightSearch = activeBundle.id === flightsBundle.id;
  const isStaySearch = activeBundle.id === staysBundle.id;
  const isTravelSearch = isFlightSearch || isStaySearch;
  const supportsCatalog = liveSiteBundles.some(bundle => bundle.id === activeBundle.id);

  useEffect(() => () => currentRequest.current?.abort(), []);

  useEffect(() => {
    if (!scrollToResults.current || !resultsSection.current) return;
    scrollToResults.current = false;
    resultsSection.current.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "start",
    });
  });

  const collecting = sourceIds.some((id) => searches[id]?.status === "loading");
  const queuedCount = sourceIds.filter(id => {
    const state = searches[id];
    return state?.status === "loading" && state.queued;
  }).length;
  const alreadySearching = draft.trim() === query && collecting;

  function startSearch(text: string) {
    if (text === query && collecting) return;
    currentRequest.current?.abort();
    scrollToResults.current = true;
    searchInput.current?.blur();
    const controller = new AbortController();
    currentRequest.current = controller;
    setShowLive(true);
    setQuery(text);
    setSource("all");
    setLimit(pageSize);
    setSearches(Object.fromEntries(sourceIds.map((id) => [id, { status: "loading" } satisfies SourceState])));

    for (const id of sourceIds) {
      void (async () => {
        let state: SourceState;
        try {
          const params = new URLSearchParams({ q: text, bundle: activeBundle.id, source: id, stream: "1" });
          const response = await fetch(`/api/live-search?${params}`, { signal: controller.signal });
          if (!response.ok || !response.body) {
            const error = await response.json().catch(() => null);
            state = { status: "failed", message: error?.error ?? "Sursa nu a putut fi verificată acum." };
          } else {
            let latest: LiveSourceResult | undefined;
            state = { status: "failed", message: "Fluxul de rezultate s-a întrerupt." };
            for await (const event of readSearchEvents(response.body)) {
              if (event.type === "heartbeat") continue;
              if (event.type === "error") {
                state = { status: "failed", message: event.error };
                break;
              }
              if (event.type === "result" || event.type === "progress") {
                latest = event.result;
                state = event.type === "result" ? { status: "done", result: latest } : { status: "loading", result: latest };
              } else {
                state = { status: "loading", queued: event.type === "queued" };
              }
              const update = state;
              if (!controller.signal.aborted) setSearches(previous => ({ ...previous, [id]: update }));
              if (event.type === "result") break;
            }
            if (state.status === "loading") {
              state = latest
                ? { status: "done", result: { ...latest, coverage: "partial" } }
                : { status: "failed", message: "Fluxul de rezultate s-a întrerupt." };
            }
          }
        } catch {
          if (!controller.signal.aborted) setSearches((previous) => {
            const old = previous[id];
            return { ...previous, [id]: old && old.status !== "failed" && old.result
              ? { status: "done", result: { ...old.result, coverage: "partial" } }
              : { status: "failed", message: "Conexiunea cu sursa a eșuat." } };
          });
          return;
        }
        if (!controller.signal.aborted) setSearches((previous) => ({ ...previous, [id]: state }));
      })();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || (isFlightSearch && !origin.trim())) return;
    if (isTravelSearch) {
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      scrollToResults.current = true;
      setQuery(text);
      if (isFlightSearch) setSearchedOrigin(origin.trim());
    } else if (supportsCatalog) {
      if (text === query && !showLive) return;
      resetResults();
      scrollToResults.current = true;
      searchInput.current?.blur();
      setShowLive(false);
      setQuery(text);
    } else startSearch(text);
  }

  function resetResults() {
    scrollToResults.current = false;
    currentRequest.current?.abort();
    setQuery("");
    setSource("all");
    setLimit(pageSize);
    setSearches({});
    setCondition("all");
    setShowLive(false);
  }

  function selectBundle(id: string) {
    if (activeBundle.id === id) return;
    resetResults();
    if (isTravelSearch || id === staysBundle.id || id === flightsBundle.id) setDraft("");
    setBundleId(id);
  }

  function updateBundles(owner: string, bundles: CustomBundle[]) {
    if ("stores" in activeBundle) {
      const updated = bundles.find(bundle => bundle.id === activeBundle.id);
      if (updated !== activeBundle) resetResults();
      if (!updated) setBundleId(foodDeliveryIasi.id);
    }
    setSavedBundles({ owner, attempt: bundleAttempt, bundles });
  }

  function clearSearch() {
    setDraft("");
    resetResults();
    searchInput.current?.focus();
  }

  function stopSearch() {
    currentRequest.current?.abort();
    setSearches((previous) => Object.fromEntries(Object.entries(previous).map(([id, state]) => [id,
      state?.status === "loading" ? { status: "done", result: { source: id as Source, offers: [], checkedPages: 0, ...state.result, coverage: "partial" } } : state,
    ])));
  }

  const visibleSources = source === "all" ? sourceIds : [source];
  const pending = visibleSources.some((id) => searches[id]?.status === "loading");
  const failed = visibleSources.some((id) => searches[id]?.status === "failed");
  const limited = visibleSources.some((id) => {
    const state = searches[id];
    return state?.status === "done" && state.result.access;
  });

  const isMarketplace = activeBundle.id === marketplacesRomania.id;
  const isElectronics = activeBundle.id === electronicsRomania.id;

  const offers = visibleSources.flatMap((id) => {
    const state = searches[id];
    return state && state.status !== "failed" ? state.result?.offers ?? [] : [];
  }).filter((offer) => !isElectronics || condition === "all" || (offer.condition ?? "unknown") === condition).sort((a, b) => (a.currency ?? "RON").localeCompare(b.currency ?? "RON")
    || (order === "asc" ? 1 : -1) * (a.priceBani - b.priceBani) || a.id.localeCompare(b.id));
  const offerGroups = isElectronics && groupProducts ? groupElectronicsOffers(offers) : offers.map((offer) => [offer]);

  return (
    <SourcesContext.Provider value={sources}>
      <main className="page-width search-page" id="main">
        <section className="discovery" aria-labelledby="page-title">
          <DiscoveryGlass />
          <div className="discovery-bundles">
              <div className="bundle-wheel-frame">
                <OptionWheel items={availableBundles.map(option => "city" in option ? `${option.name} · ${option.city}` : option.name)}
                  renderItem={(label, index) => {
                    const option = availableBundles[index];
                    const stores = "stores" in option ? option.stores : option.sources.map(id => ({ id, ...builtinSources[id] }));
                    return <span className="wheel-bundle-row">
                      <span className="wheel-bundle-name">{label}</span>
                      <span className="wheel-bundle-logos">{stores.map(store => <SourceLogo key={store.id} source={store.id} name={store.name} url={store.url} logoUrl={"logoUrl" in store ? store.logoUrl : undefined} />)}</span>
                    </span>;
                  }}
                  value={availableBundles.indexOf(activeBundle)}
                  onChange={index => selectBundle(availableBundles[index].id)}
                  textColor="#929292" activeColor="#ffffff" fontSize={2.15} spacing={1.35} inset={25} curve={0.7} tilt={9} blur={0.5} fade={0.32} minOpacity={0.12} loop />
              </div>
              {accountId && <Dialog.Root open={bundlesOpen} onOpenChange={open => { if (!bundlesBusy) setBundlesOpen(open); }}>
                <Dialog.Trigger asChild>
                  <Button type="button" className="personal-bundles-trigger" variant="outline" size="sm"><Layers3 aria-hidden="true" /> Bundleurile mele</Button>
                </Dialog.Trigger>
                <Dialog.Portal>
                  <Dialog.Overlay className="personal-bundles-overlay" />
                  <Dialog.Content className="personal-bundles-dialog" aria-describedby={undefined}>
                    <div className="personal-bundles-header">
                      <Dialog.Title>Bundleurile mele</Dialog.Title>
                      <Dialog.Close asChild><Button type="button" variant="ghost" size="icon-sm" aria-label="Închide" disabled={bundlesBusy}><X aria-hidden="true" /></Button></Dialog.Close>
                    </div>
                    {bundleList === undefined && <p role="status">Se încarcă bundle-urile…</p>}
                    {bundleList === null && <div>
                      <p role="alert">Nu am putut încărca bundle-urile salvate.</p>
                      <Button type="button" variant="outline" size="sm" onClick={() => setBundleAttempt(attempt => attempt + 1)}>Încearcă din nou</Button>
                    </div>}
                    {bundleList && <BundleManager key={accountId} bundles={bundleList} selectedId={activeBundle.id}
                      onChange={bundles => updateBundles(accountId, bundles)} onBusyChange={setBundlesBusy}
                      onSelect={bundle => { selectBundle(bundle.id); setBundlesOpen(false); }} />}
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>}
          </div>
          <nav className="discovery-nav" aria-label="Navigație principală">
            <form className={isFlightSearch ? "search-form flight-search-form" : "search-form"} role="search" onSubmit={submit}>
              {isFlightSearch ? <Input aria-label="Aeroport sau oraș de plecare" placeholder="De unde?" value={origin} maxLength={100} onChange={(event) => setOrigin(event.target.value)} /> :
                <Search size={20} aria-hidden="true" className="search-icon" />}
              <Input ref={searchInput} aria-label={isFlightSearch ? "Aeroport sau oraș de destinație" : isStaySearch ? "Destinație pentru cazare" : "Termen de căutare"} type="text" enterKeyHint="search" value={draft} maxLength={100}
                onChange={(event) => setDraft(event.target.value)} placeholder={isFlightSearch ? "Unde?" : isStaySearch ? "Oraș sau destinație…" : "Orice ai în minte…"} />
              {draft && <Button type="button" className="clear-search" variant="ghost" size="icon-sm"
                aria-label="Șterge căutarea" onClick={clearSearch}><X /></Button>}
              <Button type="submit" className="submit-search" disabled={!draft.trim() || alreadySearching || (isFlightSearch && !origin.trim())} aria-label="Caută"><ArrowUpRight size={22} aria-hidden="true" /></Button>
            </form>
            <AccountControls />
          </nav>
        </section>

        {query && (isTravelSearch ? <TravelResults key={JSON.stringify([query, searchedOrigin])} destination={query} origin={isFlightSearch ? searchedOrigin : undefined} sectionRef={resultsSection} accountId={accountId} /> :
        supportsCatalog && !showLive ? <CatalogResults key={JSON.stringify([activeBundle.id, query])} bundle={activeBundle.id} query={query}
          accountId={accountId} sectionRef={resultsSection} onLive={() => startSearch(query)} /> :
        <section ref={resultsSection} className="results" aria-labelledby="results-title">
          <div className="results-heading">
            <div>
              <h2 id="results-title">Rezultate pentru <span>„{query}”</span></h2>
              <div className="results-summary">
                <p aria-live="polite">
                  {offers.length ? `${offers.length} oferte ${collecting ? "încărcate · Căutarea continuă" : "găsite"} · ${isMarketplace ? "Prețuri grupate după monedă" : "Prețuri fără livrare"}`
                    : collecting ? queuedCount === sourceIds.length ? "Căutarea este în coadă și va porni automat." : "Se verifică paginile publice…" : null}
                  {queuedCount > 0 && queuedCount < sourceIds.length && ` · ${queuedCount} ${queuedCount === 1 ? "sursă în coadă" : "surse în coadă"}`}
                </p>
                {collecting && <Button type="button" variant="ghost" size="sm" className="h-7 rounded-full text-muted-foreground" aria-label="Oprește căutarea" onClick={stopSearch}>
                  <Square aria-hidden="true" className="size-2.5 fill-current" /> Oprește
                </Button>}
              </div>
            </div>
            <Select value={order} onValueChange={(value) => {
              setOrder(value === "desc" ? "desc" : "asc");
              setLimit(pageSize);
            }}>
              <SelectTrigger className="sort-control" aria-label="Sortează după preț">
                <span className="flex items-center gap-2"><ArrowDownUp size={16} aria-hidden="true" /><SelectValue /></span>
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="asc">Preț crescător</SelectItem>
                <SelectItem value="desc">Preț descrescător</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="source-filters" aria-label="Filtrează după platformă">
            <Button variant="secondary" aria-pressed={source === "all"}
              onClick={() => { setSource("all"); setLimit(pageSize); }}>
              <Layers3 aria-hidden="true" /> Toate sursele
            </Button>
            {sourceIds.map((id) => {
              const state = searches[id];
              return <Button key={id} variant="secondary" aria-pressed={source === id}
                onClick={() => { setSource(id); setLimit(pageSize); }}>
                <SourceMark source={id} />{sources[id].name}
                {state?.status === "loading" && <><LoaderCircle aria-label="În căutare" className="animate-spin" />{state.result && <span className="source-count">{state.result.offers.length}{state.result.totalAvailable ? ` / ${state.result.totalAvailable}` : ""}</span>}</>}
                {state?.status === "failed" && <CircleAlert aria-label="Indisponibil momentan" />}
                {state?.status === "done" && <>
                  {state.result.access && <CircleAlert aria-label="Acces limitat" />}
                  <span className="source-count">{state.result.offers.length}{state.result.totalAvailable ? ` / ${state.result.totalAvailable}` : ""}{state.result.coverage === "partial" ? " · parțial" : ""}</span>
                </>}
              </Button>;
            })}
          </div>
          {isElectronics && <div className="electronics-controls">
            <label>Starea produsului <select aria-label="Starea produsului" value={condition} onChange={(event) => { setCondition(event.target.value); setLimit(pageSize); }}>
              <option value="all">Toate stările</option>{Object.entries(conditionLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
            <label><input type="checkbox" checked={groupProducts} onChange={(event) => { setGroupProducts(event.target.checked); setLimit(pageSize); }} /> Grupează produsele identice confirmate</label>
          </div>}

          {offers.length > 0 ? (
            <>
              <FavoritesProvider key={accountId ?? "guest"} accountId={accountId}>
                <div className="offers-grid">{offerGroups.slice(0, limit).map(([first, ...alternatives]) =>
                  <OfferCard key={first.id} offer={first} sourceName={sources[first.source]?.name ?? first.restaurant} sourceLogoUrl={sources[first.source]?.logoUrl}
                    alternatives={alternatives.map(offer => ({offer, sourceName: sources[offer.source]?.name ?? offer.restaurant}))} />
                )}</div>
              </FavoritesProvider>
              <AutoLoadMore limit={limit} total={offerGroups.length} pageSize={pageSize} setLimit={setLimit} />
            </>
          ) : pending ? (
            <div className="list-status" role="status"><LoaderCircle className="size-5 animate-spin" /> Se caută pe site-uri…</div>
          ) : (
            <div className="list-status">
              <Search className="size-5" aria-hidden="true" />
              {limited ? "Poți continua căutarea direct pe site-urile de mai jos."
                : failed ? "Nu am putut verifica toate sursele." : "Nicio ofertă găsită în paginile verificate."}
              {failed && <Button variant="outline" onClick={() => startSearch(query)}>Încearcă din nou</Button>}
            </div>
          )}

          <footer className="source-status live-source-status" aria-label="Starea căutării pe site-uri">
            <ul>
              {sourceIds.map((id) => {
                const state = searches[id];
                const clothingSource = clothingRomania.sources.find((source) => source === id);
                const marketplaceSource = marketplacesRomania.sources.find((source) => source === id);
                const electronicsSource = electronicsRomania.sources.find((source) => source === id);
                const result = state && state.status !== "failed" ? state.result : undefined;
                const directSearch = clothingSource ? clothingSearchUrl(clothingSource, query)
                  : marketplaceSource ? marketplaceSearchUrl(marketplaceSource, query)
                  : electronicsSource ? electronicsSearchUrl(electronicsSource, query) : result?.searchUrl;
                const access = result?.access;
                const showDirectSearch = directSearch && (access || state?.status === "failed");
                return <li key={id}>
                  {showDirectSearch ? <strong>{sources[id].name}</strong> :
                    <a href={directSearch ?? sources[id].url} target="_blank" rel="noopener noreferrer">{sources[id].name}</a>}
                  <span>{result?.coverage === "partial" ? "Rezultate parțiale. " : ""}{access ? accessMessages[access]
                    : state?.status === "done" ? state.result.coverage
                      ? `${state.result.coverage === "complete" ? "Colectare încheiată" : "Colectare oprită"} · ${state.result.offers.length} preluate`
                      : `${state.result.checkedPages} pagini verificate`
                    : state?.status === "failed" ? state.message
                    : state?.queued ? "În coadă. Căutarea va porni automat."
                    : `Se încarcă toate rezultatele${result ? ` · ${result.offers.length} preluate` : ""}…`}</span>
                  {state?.status === "done" && state.result.note && <span>{state.result.note}</span>}
                  {result?.sections?.map((section) => <span key={section.name}>{section.name}: {section.collected}{section.totalAvailable !== undefined ? ` / ${section.totalAvailable}` : ""}</span>)}
                  {showDirectSearch && (
                    <Button asChild variant="outline" size="sm">
                      <a href={directSearch} target="_blank" rel="noopener noreferrer">Caută pe {sources[id].name}<ArrowUpRight aria-hidden="true" /></a>
                    </Button>
                  )}
                </li>;
              })}
            </ul>
          </footer>
        </section>)}
      </main>
    </SourcesContext.Provider>
  );
}
