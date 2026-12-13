import { auth, authDb } from "@/lib/auth";
import { sources, type Source } from "@/lib/catalog-types";
import { favoriteKey, type Favorite, type FavoriteOffer } from "@/lib/favorites";

export const runtime = "nodejs";

type FavoriteDocument = Favorite & { _id: string; userId: string; savedAt: Date };
const collection = authDb.collection<FavoriteDocument>("userFavorites");
const requestLimit = 32_768;
let index: Promise<string> | undefined;

async function account(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  return session?.user.id === request.headers.get("X-Favorites-Account") ? session.user : null;
}

function sameOrigin(request: Request) {
  return request.headers.get("origin") === new URL(process.env.BETTER_AUTH_URL || request.url).origin;
}

function error(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

function text(value: unknown, max: number) {
  return typeof value === "string" && value.length <= max ? value.trim() : "";
}

function webUrl(value: unknown) {
  const input = text(value, 8192);
  if (!URL.canParse(input)) return null;
  const url = new URL(input);
  return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
}

function isSource(value: string): value is Source {
  return Object.hasOwn(sources, value) || /^custom-[a-z0-9-]+$/.test(value);
}

function isCondition(value: unknown): value is NonNullable<FavoriteOffer["condition"]> {
  return value === "new" || value === "open-box" || value === "refurbished" || value === "used" || value === "unknown";
}

function readFavorite(value: unknown): Favorite | null {
  if (!value || typeof value !== "object" || !("offer" in value) || !value.offer || typeof value.offer !== "object") return null;
  const input = value.offer as Record<string, unknown>;
  const id = text(input.id, 200);
  const source = text(input.source, 80);
  const name = text(input.name, 2000);
  const restaurant = text(input.restaurant, 500);
  const url = webUrl(input.url);
  const priceBani = input.priceBani;
  if (!id || !isSource(source) || !name || !url || typeof priceBani !== "number" || !Number.isSafeInteger(priceBani) || priceBani < 0) return null;

  const sourceName = sources[source as keyof typeof sources]?.name || ("sourceName" in value && text(value.sourceName, 500)) || restaurant || new URL(url).hostname;
  const offer: FavoriteOffer = { id, source, name, restaurant, url, priceBani, image: webUrl(input.image) };
  const currency = text(input.currency, 3);
  if (/^[A-Z]{3}$/.test(currency)) offer.currency = currency;
  for (const field of ["location", "seller", "availability"] as const) {
    const label = text(input[field], 500);
    if (label) offer[field] = label;
  }
  const timestamp = Date.parse(text(input.updatedAt, 64));
  if (Number.isFinite(timestamp)) offer.updatedAt = new Date(timestamp).toISOString();
  if (isCondition(input.condition)) offer.condition = input.condition;
  return { offer, sourceName };
}

function documentId(userId: string, key: string) {
  return JSON.stringify([userId, key]);
}

export async function GET(request: Request) {
  const user = await account(request);
  if (!user) return error("Conectează-te pentru a vedea favoritele.", 401);
  index ??= collection.createIndex({ userId: 1, savedAt: -1 }).catch((failure) => {
    index = undefined;
    throw failure;
  });
  await index;
  const favorites = await collection.find({ userId: user.id }, { projection: { _id: 0, offer: 1, sourceName: 1 } }).sort({ savedAt: -1 }).toArray();
  return Response.json({ favorites }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return error("Origine nepermisă.", 403);
  const user = await account(request);
  if (!user) return error("Conectează-te pentru a salva favorite.", 401);
  if (Number(request.headers.get("content-length")) > requestLimit) return error("Cerere prea mare.", 413);
  const body = await request.text();
  if (body.length > requestLimit) return error("Cerere prea mare.", 413);

  let favorite: Favorite | null;
  try {
    favorite = readFavorite(JSON.parse(body));
  } catch {
    favorite = null;
  }
  if (!favorite) return error("Oferta este invalidă.", 400);
  const _id = documentId(user.id, favoriteKey(favorite.offer));
  const saved = await collection.findOneAndUpdate({ _id }, { $setOnInsert: { ...favorite, userId: user.id, savedAt: new Date() } }, {
    upsert: true,
    returnDocument: "after",
    projection: { _id: 0, offer: 1, sourceName: 1 },
  });
  if (!saved) return error("Nu am putut salva produsul.", 500);
  return Response.json({ favorite: saved });
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return error("Origine nepermisă.", 403);
  const user = await account(request);
  if (!user) return error("Conectează-te pentru a modifica favoritele.", 401);
  const key = text(new URL(request.url).searchParams.get("key"), 281);
  if (!key) return error("Oferta este invalidă.", 400);
  await collection.deleteOne({ _id: documentId(user.id, key), userId: user.id });
  return new Response(null, { status: 204 });
}
