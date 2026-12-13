import { decodeCatalogCursor } from "@/lib/catalog-index";
import { liveSiteBundles } from "@/lib/catalog-types";
import { getPublicCatalog } from "@/lib/public-catalog";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const bundle = liveSiteBundles.find(item => item.id === params.get("bundle"));
  const query = params.get("q")?.trim().slice(0, 100);
  const selected = params.get("source") ?? "all";
  const source = selected === "all" ? "all" : bundle?.sources.find(id => id === selected);
  const order = params.get("order") === "desc" ? "desc" : "asc";
  const encoded = params.get("after");
  const after = encoded ? decodeCatalogCursor(encoded) : null;
  if (!bundle || !query || !source || (encoded && !after)) {
    return Response.json({ error: "Verifică bundle-ul și termenul de căutare." }, { status: 400 });
  }
  const catalog = await getPublicCatalog();
  return Response.json(catalog.search(query, bundle.sources, source, order, after), {
    headers: { "Cache-Control": "public, max-age=5, s-maxage=15, stale-while-revalidate=30" },
  });
}
