export const sources = {
  wolt: { name: "Wolt", url: "https://wolt.com/ro/rou/iasi" },
  glovo: { name: "Glovo", url: "https://glovoapp.com/ro/ro/iasi" },
  iasi: { name: "Iași Delivery", url: "https://iasi-delivery.ro/" },
  temu: { name: "Temu", url: "https://www.temu.com/ro" },
  shein: { name: "SHEIN", url: "https://ro.shein.com/" },
  zara: { name: "Zara", url: "https://www.zara.com/ro/ro/" },
  bershka: { name: "Bershka", url: "https://www.bershka.com/ro/" },
  hm: { name: "H&M", url: "https://www2.hm.com/ro_ro/" },
  massimodutti: { name: "Massimo Dutti", url: "https://www.massimodutti.com/ro/" },
  olx: { name: "OLX", url: "https://www.olx.ro/" },
  autovit: { name: "Autovit", url: "https://www.autovit.ro/" },
  lajumate: { name: "LaJumate", url: "https://lajumate.ro/" },
  facebook: { name: "Facebook Marketplace", url: "https://www.facebook.com/marketplace/" },
  emag: { name: "eMAG", url: "https://www.emag.ro/" },
  altex: { name: "Altex", url: "https://altex.ro/" },
  flanco: { name: "Flanco", url: "https://www.flanco.ro/" },
  evomag: { name: "evoMAG", url: "https://www.evomag.ro/" },
  pcgarage: { name: "PC Garage", url: "https://www.pcgarage.ro/" },
  booking: { name: "Booking.com", url: "https://www.booking.com/index.ro.html" },
  airbnb: { name: "Airbnb", url: "https://www.airbnb.com.ro/" },
  travelminit: { name: "Travelminit", url: "https://travelminit.ro/" },
  googleflights: { name: "Google Flights", url: "https://www.google.com/travel/flights?hl=ro&curr=RON" },
  skyscanner: { name: "Skyscanner", url: "https://www.skyscanner.ro/" },
  vola: { name: "Vola.ro", url: "https://www.vola.ro/bilete-avion" },
  kiwi: { name: "Kiwi.com", url: "https://www.kiwi.com/ro/" },
} as const;

export type Source = keyof typeof sources | `custom-${string}`;

export const foodDeliveryIasi = {
  id: "delivery-iasi",
  name: "Livrare",
  city: "Iași",
  sources: ["wolt", "glovo", "iasi"] as const satisfies readonly Source[],
} as const;

export const clothingRomania = {
  id: "clothing-ro",
  name: "Haine",
  sources: ["zara", "bershka", "hm", "massimodutti"] as const satisfies readonly Source[],
} as const;

export const marketplacesRomania = {
  id: "marketplaces-ro",
  name: "Anunțuri",
  sources: ["olx", "autovit", "lajumate", "facebook"] as const satisfies readonly Source[],
} as const;

export const electronicsRomania = {
  id: "electronics-ro",
  name: "Electronice & Electrocasnice",
  sources: ["emag", "altex", "flanco", "evomag", "pcgarage"] as const satisfies readonly Source[],
} as const;

export const staysBundle = {
  id: "stays",
  name: "Cazări",
  sources: ["booking", "airbnb", "travelminit"] as const satisfies readonly Source[],
} as const;

export const flightsBundle = {
  id: "flights",
  name: "Zboruri",
  sources: ["googleflights", "skyscanner", "vola", "kiwi"] as const satisfies readonly Source[],
} as const;

export const liveSiteBundles = [foodDeliveryIasi, clothingRomania, marketplacesRomania, electronicsRomania] as const;
export const siteBundles = [...liveSiteBundles, staysBundle, flightsBundle] as const;
export type SiteBundle = { id: string; name: string; city?: string; sources: readonly Source[] };

export type Offer = {
  id: string;
  source: Source;
  restaurant: string;
  name: string;
  category: string;
  priceBani: number;
  currency?: string;
  url: string;
  image: string | null;
  location?: string;
  updatedAt?: string;
  seller?: string;
  condition?: "new" | "open-box" | "refurbished" | "used" | "unknown";
  availability?: string;
  ean?: string;
  mpn?: string;
  brand?: string;
};

export type SourceCatalog = {
  source: Source;
  updatedAt: string | null;
  checkedAt: string;
  successfulMenus: number;
  expectedMenus: number;
  offers: Offer[];
};

export type SearchResult = {
  total: number;
  offers: (Omit<Offer, "updatedAt"> & { updatedAt: string | null })[];
  sources: (Omit<SourceCatalog, "offers"> & { matchingOffers: number; indexedMenus: number })[];
};

export type LiveSourceResult = {
  source: Source;
  offers: Offer[];
  checkedPages: number;
  access?: "login" | "verification" | "blocked" | "unreadable";
  searchUrl?: string;
  note?: string;
  coverage?: "collecting" | "complete" | "partial";
  totalAvailable?: number;
  sections?: { name: string; collected: number; totalAvailable?: number }[];
};
