import assert from "node:assert/strict";
import { chromium } from "playwright";

// Run against an already-running local dev server. Only public, mocked search requests are used.
const base = process.env.TRAVEL_TEST_URL ?? "http://localhost:3000";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const browser = await chromium.launch({ headless: true });
const fixture = (source, priceBani, currency = "RON") => ({ source, checkedPages: 1, coverage: "partial", offers: [{ id: `${source}-${priceBani}`, source, restaurant: source, name: `${source} ofertă verificată`, category: "Travel", priceBani, currency, url: "https://example.com", image: null, location: "2 adulți · total pentru perioada selectată" }] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const requests = new Set();
  let releaseBooking;
  const bookingPending = new Promise(resolve => { releaseBooking = resolve; });
  await page.route("**/api/travel-search?**", async route => {
    const params = new URL(route.request().url()).searchParams;
    const source = params.get("source");
    requests.add(source);
    if (source === "booking") await bookingPending;
    if (source === "travelminit") {
      assert.equal(params.get("stream"), "1");
      const frames = [{ type: "queued" }, { type: "started" }, { type: "result", result: fixture(source, 36000) }];
      await route.fulfill({ contentType: "application/x-ndjson", body: frames.map(frame => JSON.stringify(frame) + "\n").join("") });
      return;
    }
    await route.fulfill({ json: fixture(source, source === "airbnb" ? 40000 : 45000) }).catch(() => undefined);
  });
  await page.goto(base);
  const wheel = page.getByRole("listbox");
  await wheel.focus();
  await wheel.press("Home");
  for (let i = 0; i < 4; i++) await wheel.press("ArrowDown");
  await page.getByRole("textbox", { name: "Destinație pentru cazare" }).fill("Brașov");
  await page.getByRole("button", { name: "Caută", exact: true }).click();
  await page.getByLabel("Check-in", { exact: true }).fill("2027-02-20");
  await page.getByLabel("Check-out", { exact: true }).fill("2027-02-22");
  await page.getByRole("button", { name: "Compară prețuri", exact: true }).click();
  await page.locator(".offer-card").filter({ hasText: "travelminit ofertă" }).waitFor();
  await page.locator(".offer-card").filter({ hasText: "airbnb ofertă" }).waitFor();
  assert.deepEqual([...requests].sort(), ["airbnb", "booking", "travelminit"]);
  assert.ok(await page.getByRole("button", { name: "Oprește căutarea" }).isVisible());
  releaseBooking();
  await page.locator(".offer-card").filter({ hasText: "booking ofertă" }).waitFor();
  assert.equal(await page.locator(".travel-source-card").count(), 3);
  assert.equal(await page.locator(".offer-card").count(), 3);
  await page.getByRole("combobox", { name: "Filtrează după site" }).click();
  await page.getByRole("option", { name: "Airbnb", exact: true }).click();
  assert.equal(await page.locator(".offer-card").count(), 1);
  await page.getByRole("link", { name: "Vezi airbnb ofertă verificată pe Airbnb" }).waitFor();

  await page.unroute("**/api/travel-search?**");
  requests.clear();
  let releaseKiwi;
  const kiwiPending = new Promise(resolve => { releaseKiwi = resolve; });
  await page.route("**/api/travel-search?**", async route => {
    const source = new URL(route.request().url()).searchParams.get("source");
    requests.add(source);
    if (source === "kiwi") await kiwiPending;
    await route.fulfill({ json: source === "skyscanner" || source === "kiwi"
      ? { source, checkedPages: 0, offers: [], access: "verification", note: "Site-ul cere verificare în browser." }
      : fixture(source, source === "vola" ? 30156 : 162600, source === "vola" ? "EUR" : "RON") }).catch(() => undefined);
  });
  await wheel.focus();
  await wheel.press("End");
  await page.getByRole("textbox", { name: "Aeroport sau oraș de plecare" }).fill("Iași");
  await page.getByRole("textbox", { name: "Aeroport sau oraș de destinație" }).fill("Roma");
  await page.getByRole("button", { name: "Caută", exact: true }).click();
  await page.getByLabel("Plecare", { exact: true }).fill("2027-02-20");
  await page.getByRole("button", { name: "Compară prețuri", exact: true }).click();
  await page.locator(".offer-card").filter({ hasText: "vola ofertă" }).waitFor();
  await page.locator(".offer-card").filter({ hasText: "googleflights ofertă" }).waitFor();
  assert.deepEqual([...requests].sort(), ["googleflights", "kiwi", "skyscanner", "vola"]);
  assert.ok((await page.locator(".travel-source-card").filter({ hasText: "Vola.ro" }).innerText()).includes("301,56 EUR"));
  assert.ok((await page.locator(".travel-source-card").filter({ hasText: "Skyscanner" }).innerText()).includes("verificare"));
  await page.getByRole("button", { name: "Oprește căutarea" }).click();
  assert.equal(await page.locator(".offer-card").count(), 2);
  releaseKiwi();
  await page.locator(".travel-source-card").filter({ hasText: "Kiwi.com" }).getByText(/Căutare oprită/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator(".offer-card").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/tmp/check-travel-results-mobile.png" });
  console.log("PASS toate sursele solicitate, rezultate independente, filtrare, monede distincte, erori izolate, oprire cu păstrarea ofertelor, mobil fără overflow");
} finally { await browser.close(); }
