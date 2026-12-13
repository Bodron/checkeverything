import { marketplacesRomania } from "./catalog-types";

export type MarketplaceSource = (typeof marketplacesRomania.sources)[number];

function slug(query: string) {
  return query.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
}

export function marketplaceSearchUrl(source: MarketplaceSource, query: string): string {
  switch (source) {
    case "olx": return `https://www.olx.ro/oferte/q-${encodeURIComponent(slug(query))}/`;
    case "lajumate": return `https://lajumate.ro/anunturi/c/${encodeURIComponent(slug(query))}`;
    case "autovit": return `https://www.autovit.ro/autoturisme/q-${encodeURIComponent(slug(query))}`;
    case "facebook": {
      const url = new URL("https://www.facebook.com/marketplace/bucharest/search");
      url.searchParams.set("query", query);
      return url.href;
    }
  }
}
