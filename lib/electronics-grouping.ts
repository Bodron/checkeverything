import type { Offer } from "./catalog-types";

const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
const colors: Record<string, string> = { alb: "white", alba: "white", white: "white", negru: "black", neagra: "black", black: "black", albastru: "blue", blue: "blue", rosu: "red", red: "red", gri: "gray", grey: "gray", gray: "gray", argintiu: "silver", silver: "silver" };
function variant(offer: Offer) {
  const name = normalize(offer.name);
  return {
    capacity: [...name.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(TB|GB)\b/gi)].map((match) => Number(match[1].replace(",", ".")) * (match[2].toUpperCase() === "TB" ? 1000 : 1)).sort((a, b) => a - b).join("-"),
    color: name.split(/[^a-z]+/).map((word) => colors[word]).filter(Boolean).join("-"),
    edition: /\bdigital\b/.test(name) ? "digital" : /\b(disc|disk)\b/.test(name) ? "disc" : "",
  };
}
function compatible(a: Offer, b: Offer) {
  const left = variant(a), right = variant(b);
  return (Object.keys(left) as (keyof typeof left)[]).every((key) => !left[key] || !right[key] || left[key] === right[key]);
}

export function groupElectronicsOffers(offers: Offer[]): Offer[][] {
  const groups: Offer[][] = [];
  const identities = new Map<string, Offer[][]>();
  for (const offer of offers) {
    const condition = offer.condition ?? "unknown";
    const mpn = offer.mpn?.trim().toUpperCase();
    const identity = offer.ean ? `gtin:${offer.ean.padStart(14, "0")}`
      : offer.brand && mpn && /^[A-Z0-9][A-Z0-9._/-]{3,}$/.test(mpn) ? `mpn:${normalize(offer.brand).trim()}:${mpn}` : null;
    // Unknown condition, a title or a store SKU cannot prove comparable product identity.
    const key = identity && condition !== "unknown" ? `${identity}:${condition}` : `offer:${offer.id}`;
    const candidates = identities.get(key) ?? [];
    const existing = candidates.find((group) => group.every((other) => compatible(offer, other)));
    if (existing) existing.push(offer);
    else {
      const group = [offer];
      candidates.push(group); groups.push(group); identities.set(key, candidates);
    }
  }
  return groups;
}
