"use client";

import { useState } from "react";
import Image from "next/image";
import { Search, UtensilsCrossed } from "lucide-react";
import { FavoriteButton } from "@/components/favorites";
import { SourceLogo } from "@/components/source-logo";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { flightsBundle, foodDeliveryIasi, staysBundle } from "@/lib/catalog-types";
import type { Favorite } from "@/lib/favorites";

export const prices = new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const conditionLabels = { new: "Nou", "open-box": "Resigilat", refurbished: "Recondiționat", used: "Utilizat", unknown: "Stare nespecificată" } as const;

export function OfferCard({ offer, sourceName, sourceLogoUrl, alternatives = [] }: Favorite & { sourceLogoUrl?: string; alternatives?: Favorite[] }) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const isFood = foodDeliveryIasi.sources.some((source) => source === offer.source);
  const isTravel = [...flightsBundle.sources, ...staysBundle.sources].some((source) => source === offer.source);
  const optimizeImage = offer.image?.startsWith('https://images.asos-media.com/products/');

  return (
    <Card className="offer-card group" role="group" aria-label={offer.name}>
      <a className="offer-card-link" href={offer.url} target="_blank" rel="noopener noreferrer"
        aria-label={`Vezi ${offer.name} pe ${sourceName}`} />
      <div className="offer-media">
        {offer.image && failedImage !== offer.image ? optimizeImage ? (
          <Image src={offer.image} alt="" fill sizes="(width < 380px) 100vw, (max-width: 680px) 50vw, (max-width: 990px) and (hover: none) and (pointer: coarse) 50vw, (max-width: 990px) 33vw, 25vw" onError={() => setFailedImage(offer.image)} />
        ) : (
          // Source photos have varying remote hosts and are loaded directly by the browser.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={offer.image} alt="" loading="lazy" decoding="async" onError={() => setFailedImage(offer.image)} />
        ) : isFood ? <UtensilsCrossed aria-hidden="true" className="size-8 text-[#ba8c72]" />
          : <Search aria-hidden="true" className="size-8 text-[#ba8c72]" />}
        <FavoriteButton offer={offer} sourceName={sourceName} className="offer-favorite" />
      </div>
      <CardContent className="offer-body">
        <div className="offer-description"><div className="offer-description-content">
        {isFood && <p className="restaurant-name">{offer.restaurant}</p>}
        {(isTravel || offer.source.startsWith('custom-')) && <p className="restaurant-name">{sourceName}</p>}
        <h3 title={offer.name}>{offer.name}</h3>
        {offer.location && <p className="restaurant-name">{offer.location}</p>}
          {alternatives.map(({offer: alternative, sourceName: alternativeSource}) => <div className="offer-alternative" key={alternative.id}>
            <a href={alternative.url} target="_blank" rel="noopener noreferrer">
              <span>{alternativeSource}{alternative.seller ? ` · ${alternative.seller}` : ''}</span>
              <strong>{prices.format(alternative.priceBani / 100)} {alternative.currency ?? 'RON'}</strong>
            </a>
            <FavoriteButton offer={alternative} sourceName={alternativeSource} />
          </div>)}
        </div></div>
        <div className="offer-price-row">
          <div className="offer-price">{prices.format(offer.priceBani / 100)} <span>{!offer.currency || offer.currency === "RON" ? "lei" : offer.currency}</span></div>
          <Badge className="provider-badge provider-mark">
            <SourceLogo source={offer.source} name={sourceName} url={offer.url} logoUrl={sourceLogoUrl} />
          </Badge>
        </div>
      </CardContent>
    </Card>
  );
}
