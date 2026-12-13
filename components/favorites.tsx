"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { favoriteKey, type Favorite } from "@/lib/favorites";

type FavoritesState = {
  items: Map<string, Favorite> | null;
  loading: boolean;
  pending: ReadonlySet<string>;
  toggle: (favorite: Favorite) => void;
};

const FavoritesContext = createContext<FavoritesState | null>(null);

export function useFavorites() {
  return useContext(FavoritesContext);
}

export function FavoritesProvider({ accountId, children }: { accountId?: string; children: ReactNode }) {
  const [items, setItems] = useState<FavoritesState["items"]>(null);
  const [pending, setPending] = useState<FavoritesState["pending"]>(new Set());
  const activeChanges = useRef(new Set<string>());
  const [loadError, setLoadError] = useState(false);
  const [changeError, setChangeError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    void fetch("/api/favorites", {
      signal: controller.signal,
      headers: { "X-Favorites-Account": accountId },
    }).then(async (response) => {
      if (!response.ok) throw new Error();
      const { favorites }: { favorites: Favorite[] } = await response.json();
      if (!controller.signal.aborted) setItems(new Map(favorites.map((favorite) => [favoriteKey(favorite.offer), favorite])));
    }).catch(() => {
      if (!controller.signal.aborted) setLoadError(true);
    });
    return () => controller.abort();
  }, [accountId, attempt]);

  async function toggle(favorite: Favorite) {
    const key = favoriteKey(favorite.offer);
    if (!accountId || !items || activeChanges.current.has(key)) return;
    const removing = items.has(key);
    activeChanges.current.add(key);
    setPending(new Set(activeChanges.current));
    setChangeError("");

    try {
      const headers = { "X-Favorites-Account": accountId };
      const response = removing
        ? await fetch(`/api/favorites?${new URLSearchParams({ key })}`, { method: "DELETE", headers })
        : await fetch("/api/favorites", {
          method: "PUT",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify(favorite),
        });
      if (response.status === 401) {
        setChangeError("Sesiunea s-a schimbat. Reconectează-te pentru a modifica favoritele.");
        return;
      }
      if (!response.ok) throw new Error();
      const saved: Favorite | null = removing ? null : (await response.json()).favorite;
      setItems((current) => {
        const updated = new Map(current);
        updated.delete(key);
        return saved ? new Map([[key, saved], ...updated]) : updated;
      });
    } catch {
      setChangeError(removing ? "Nu am putut scoate produsul din favorite. Încearcă din nou." : "Nu am putut salva produsul. Încearcă din nou.");
    } finally {
      activeChanges.current.delete(key);
      setPending(new Set(activeChanges.current));
    }
  }

  return <FavoritesContext.Provider value={accountId ? { items, loading: !items && !loadError, pending, toggle } : null}>
    {loadError && <div className="favorites-feedback">
      <p role="alert">Nu am putut încărca favoritele.</p>
      <Button variant="outline" size="sm" onClick={() => { setLoadError(false); setAttempt((current) => current + 1); }}>Încearcă din nou</Button>
    </div>}
    {changeError && <p className="favorites-feedback" role="alert">{changeError}</p>}
    {children}
  </FavoritesContext.Provider>;
}

export function FavoriteButton({ offer, sourceName, className }: Favorite & { className?: string }) {
  const favorites = useFavorites();
  if (!favorites) return null;
  const key = favoriteKey(offer);
  const saved = favorites.items?.has(key) ?? false;
  const pending = favorites.pending.has(key);

  return <Button
    type="button"
    variant="outline"
    size="icon"
    className={className ? `favorite-button ${className}` : "favorite-button"}
    title={saved ? "Scoate din favorite" : "Adaugă la favorite"}
    aria-label={`Favorit pentru ${offer.name}`}
    aria-pressed={saved}
    aria-busy={pending}
    disabled={!favorites.items || pending}
    onClick={() => favorites.toggle({ offer, sourceName })}
  >
    <Heart aria-hidden="true" />
  </Button>;
}
