import { electronicsRomania } from "./catalog-types";

export type ElectronicsSource = (typeof electronicsRomania.sources)[number];

export function electronicsSearchUrl(source: ElectronicsSource, query: string): string {
  switch (source) {
    case "emag": return `https://www.emag.ro/search/${encodeURIComponent(query)}`;
    case "pcgarage": return `https://www.pcgarage.ro/cauta/${encodeURIComponent(query)}`;
    case "altex": {
      const url = new URL("https://altex.ro/cauta/");
      url.searchParams.set("q", query);
      return url.href;
    }
    case "flanco": {
      const url = new URL("https://www.flanco.ro/catalogsearch/result/");
      url.searchParams.set("q", query);
      return url.href;
    }
    case "evomag": {
      const url = new URL("https://www.evomag.ro/");
      url.searchParams.set("sn.q", query);
      return url.href;
    }
  }
}
