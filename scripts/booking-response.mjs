// Read only the fields needed to diagnose a search. Booking's verification metadata
// also contains IP/session information; never return or log the decoded object.
export function inspectBookingResponse($, pageUrl = "") {
  let trafficType = "unknown";
  try {
    const encoded = $('meta[name="booking-verification"]').attr("content");
    const metadata = JSON.parse(Buffer.from(encoded ?? "", "base64").toString("utf8"));
    if (metadata.ut === "bot") trafficType = "bot";
  } catch { /* Missing metadata is not evidence that the request was blocked. */ }

  const searches = [];
  for (const script of $('script[data-capla-store-data="apollo"]').toArray()) {
    let root;
    try { root = JSON.parse($(script).text()).ROOT_QUERY; } catch { continue; }
    for (const [field, response] of Object.entries(root?.searchQueries ?? {})) {
      if (!field.startsWith("search(")) continue;
      const serialized = field.slice(7, -1);
      let input;
      try { input = JSON.parse(serialized).input; }
      catch {
        try { input = JSON.parse(serialized.replace(/\\"/g, '"')).input; } catch { continue; }
      }
      if (!input) continue;
      searches.push({
        destinationId: input.location?.destId ?? null,
        destinationType: input.location?.destType ?? null,
        destination: input.location?.searchString ?? null,
        checkin: input.dates?.checkin ?? null,
        checkout: input.dates?.checkout ?? null,
        adults: input.nbAdults ?? null,
        rooms: input.nbRooms ?? null,
        doAvailabilityCheck: input.doAvailabilityCheck ?? null,
        resultType: response?.__typename ?? null,
      });
    }
  }
  const propertyCards = $('[data-testid="property-card"]').length;
  const cityPage = URL.canParse(pageUrl) && /^\/city\//.test(new URL(pageUrl).pathname);
  const redirected = Boolean(cityPage || searches.some(search => search.resultType === "Redirect"));
  // The flag doAvailabilityCheck alone is not a bot-detection signal.
  const blocked = trafficType === "bot" && redirected && propertyCards === 0;
  return { trafficType, propertyCards, redirected, blocked, searches };
}
