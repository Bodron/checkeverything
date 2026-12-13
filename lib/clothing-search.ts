import { clothingRomania } from "./catalog-types";

export type ClothingSource = (typeof clothingRomania.sources)[number];

export function clothingSearchUrl(source: ClothingSource, query: string): string {
  switch (source) {
    case "zara": {
      const url = new URL("https://www.zara.com/ro/ro/search");
      url.searchParams.set("searchTerm", query);
      return url.href;
    }
    case "bershka": {
      return `https://www.bershka.com/ro/q/${encodeURIComponent(query)}`;
    }
    case "hm": {
      const url = new URL("https://www2.hm.com/ro_ro/search-results.html");
      // H&M's Romanian search treats the unaccented spelling as a broad fallback.
      const localizedQuery = query.replace(/\bcamasa\b/gi, "cămașă").replace(/\bcamasi\b/gi, "cămăși");
      url.searchParams.set("q", localizedQuery);
      return url.href;
    }
    case "massimodutti": {
      const url = new URL("https://www.massimodutti.com/ro/search");
      url.searchParams.set("searchTerm", query);
      return url.href;
    }
  }
}
