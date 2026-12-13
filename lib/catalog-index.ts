import type { Offer, Source } from "./catalog-types";

export type CatalogSource = { source: Source; updatedAt: string | null; count: number };
export type CatalogPage = { offers: Offer[]; sources: CatalogSource[]; next: string | null };
type CatalogInput = { source: Source; updatedAt: string | null; offers: Offer[] };
type PriceKey = Pick<Offer, "id" | "priceBani" | "currency"> & { source: string };
export type CatalogOrder = "asc" | "desc";
type Group = { offers: Offer[]; terms: Map<string, Uint32Array> };

const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const currency = (offer: PriceKey) => offer.currency ?? "RON";
const pageSize = 12;

function tokenList(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/shawarma|shaworma|shaurma|shaourma|saorma/g, "shaorma").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function comparePrice(a: PriceKey, b: PriceKey, order: CatalogOrder) {
  const withinCurrency = a.priceBani - b.priceBani || compareText(a.source, b.source) || compareText(a.id, b.id);
  return compareText(currency(a), currency(b)) || (order === "desc" ? -withinCurrency : withinCurrency);
}

function lowerBound(length: number, before: (index: number) => boolean) {
  let left = 0;
  let right = length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (before(mid)) left = mid + 1;
    else right = mid;
  }
  return left;
}

export function decodeCatalogCursor(value: string): PriceKey | null {
  if (value.length > 1024 || !/^[\w-]+$/.test(value)) return null;
  try {
    const [curr, priceBani, source, id] = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    return typeof curr === "string" && /^[A-Z]{3}$/.test(curr) && Number.isSafeInteger(priceBani) && priceBani > 0
      && typeof source === "string" && typeof id === "string"
      ? { currency: curr, priceBani, source, id } : null;
  } catch {
    return null;
  }
}

function encodeCursor(offer: Offer) {
  return Buffer.from(JSON.stringify([currency(offer), offer.priceBani, offer.source, offer.id])).toString("base64url");
}

function indexGroup(offers: Offer[]): Group {
  offers.sort((a, b) => comparePrice(a, b, "asc"));
  const pending = new Map<string, number[]>();
  offers.forEach((offer, row) => {
    const tokens = new Set(tokenList([offer.name, offer.restaurant, offer.category, offer.brand, offer.mpn, offer.ean].join(" ")));
    for (const token of tokens) {
      const rows = pending.get(token);
      if (rows) rows.push(row);
      else pending.set(token, [row]);
    }
  });
  return { offers, terms: new Map([...pending].map(([token, rows]) => [token, Uint32Array.from(rows)])) };
}

function groupMatches(group: Group, tokens: string[], order: CatalogOrder, after: PriceKey | null) {
  const postings: Uint32Array[] = [];
  for (const token of tokens) {
    const rows = group.terms.get(token);
    if (!rows) return [];
    postings.push(rows);
  }
  postings.sort((a, b) => a.length - b.length);
  const [rare, ...required] = postings;
  const rowAt = order === "desc" ? (index: number) => rare[rare.length - 1 - index] : (index: number) => rare[index];
  const start = after ? lowerBound(rare.length, i => comparePrice(group.offers[rowAt(i)], after, order) <= 0) : 0;

  const found: Offer[] = [];
  for (let i = start; i < rare.length && found.length <= pageSize; i++) {
    const row = rowAt(i);
    if (required.every(rows => rows[lowerBound(rows.length, index => rows[index] < row)] === row)) {
      found.push(group.offers[row]);
    }
  }
  return found;
}

export function buildCatalogIndex(snapshots: CatalogInput[]) {
  const indexed = new Map(snapshots.map(snapshot => {
    const currencies = new Map<string, Offer[]>();
    const unique = new Map(snapshot.offers.map(offer => [offer.id, offer]));
    for (const offer of unique.values()) {
      const key = currency(offer);
      const group = currencies.get(key) ?? [];
      group.push(offer);
      currencies.set(key, group);
    }
    return [snapshot.source, {
      info: { source: snapshot.source, updatedAt: snapshot.updatedAt, count: unique.size },
      groups: [...currencies.values()].map(indexGroup),
    }] as const;
  }));

  return {
    search(query: string, bundle: readonly Source[], source: Source | "all", order: CatalogOrder, after: PriceKey | null): CatalogPage {
      const tokens = [...new Set(tokenList(query))];
      const sources = bundle.map(id => indexed.get(id)?.info ?? { source: id, count: 0, updatedAt: null });
      const candidates = tokens.length ? bundle.flatMap(id => source === "all" || source === id
        ? indexed.get(id)?.groups.flatMap(group => groupMatches(group, tokens, order, after)) ?? [] : []) : [];
      candidates.sort((a, b) => comparePrice(a, b, order));
      const offers = candidates.slice(0, pageSize);
      return { sources, offers, next: candidates.length > pageSize ? encodeCursor(offers.at(-1)!) : null };
    },
  };
}
