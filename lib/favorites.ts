import type { Offer } from "@/lib/catalog-types";

export type FavoriteOffer = Omit<Offer, "category" | "ean" | "mpn" | "brand">;

export type Favorite = {
  offer: FavoriteOffer;
  sourceName: string;
};

export function favoriteKey(offer: Pick<Offer, "source" | "id">) {
  return `${offer.source}:${offer.id}`;
}
