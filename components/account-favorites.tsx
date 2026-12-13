"use client";

import { FavoritesProvider, useFavorites } from "@/components/favorites";
import { OfferCard } from "@/components/offer-card";

function FavoriteList() {
  const favorites = useFavorites();
  if (favorites?.loading) return <p role="status">Se încarcă favoritele…</p>;
  if (!favorites?.items) return null;
  if (favorites.items.size === 0) return <p>Adaugă produse folosind inima de pe cardurile din rezultate.</p>;

  return <>
    <p>Prețurile afișate sunt cele de la salvare.</p>
    <div className="offers-grid">
      {Array.from(favorites.items, ([key, favorite]) => <OfferCard key={key} {...favorite} />)}
    </div>
  </>;
}

export function AccountFavorites({ accountId }: { accountId: string }) {
  return <section className="account-favorites" aria-labelledby="favorites-heading">
    <h2 id="favorites-heading">Favorite</h2>
    <FavoritesProvider key={accountId} accountId={accountId}>
      <FavoriteList />
    </FavoritesProvider>
  </section>;
}
