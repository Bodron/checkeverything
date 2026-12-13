import { searchOffers } from "@/lib/catalog";
import { foodDeliveryIasi } from "@/lib/catalog-types";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.trim().slice(0, 100) ?? "";
  const requestedSource = params.get("source") ?? "";
  const source = foodDeliveryIasi.sources.find((source) => source === requestedSource) ?? "all";
  const order = params.get("order") === "desc" ? "desc" : "asc";
  const requestedOffset = Number(params.get("offset") ?? 0);
  const offset = Number.isSafeInteger(requestedOffset) ? Math.max(0, requestedOffset) : 0;

  try {
    const result = await searchOffers(query, source, order, 12, offset);
    return Response.json(result);
  } catch (error) {
    console.error("Search failed", error);
    return Response.json({ error: "Catalogul nu este disponibil momentan." }, { status: 503 });
  }
}
