import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";

// Exercise the real TS URL builder with its catalog constants, using the project's compiler.
const compiledDirectory = await mkdtemp(join(tmpdir(), "check-travel-urls-"));
after(() => rm(compiledDirectory, { recursive: true, force: true }));
for (const name of ["catalog-types", "travel-search"]) {
  const source = await readFile(new URL(`../lib/${name}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  await writeFile(join(compiledDirectory, `${name}.js`), compiled.outputText);
}
const { travelSourceUrl } = createRequire(import.meta.url)(join(compiledDirectory, "travel-search.js"));
const criteria = { origin: "Iași", destination: "București", start: "2027-02-20", end: "2027-02-22", adults: 2 };

test("Kiwi preserves the city scope, exact dates and passenger count", () => {
  const url = new URL(travelSourceUrl("kiwi", criteria));
  assert.equal(url.origin, "https://www.kiwi.com");
  assert.equal(url.pathname, "/deep");
  assert.deepEqual(Object.fromEntries(url.searchParams), { from: "IAS", to: "BUH", departure: "2027-02-20", adults: "2", currency: "RON", lang: "en", return: "2027-02-22" });
});

test("Kiwi keeps explicit airports and omits the return date for a one-way flight", () => {
  const url = new URL(travelSourceUrl("kiwi", { ...criteria, destination: "OTP", end: "", adults: 3 }));
  assert.equal(url.searchParams.get("to"), "OTP");
  assert.equal(url.searchParams.get("adults"), "3");
  assert.equal(url.searchParams.has("return"), false);
  assert.equal(new URL(travelSourceUrl("kiwi", { ...criteria, destination: "BBU" })).searchParams.get("to"), "BBU");
});

test("Kiwi handles a Bucharest city origin while retaining other providers' airport convention", () => {
  assert.equal(new URL(travelSourceUrl("kiwi", { ...criteria, origin: "Bucharest", destination: "Roma" })).searchParams.get("from"), "BUH");
  assert.equal(new URL(travelSourceUrl("kiwi", { ...criteria, destination: "Roma" })).searchParams.get("to"), "ROM");
  assert.match(new URL(travelSourceUrl("googleflights", { ...criteria, origin: "București", destination: "Roma" })).searchParams.get("q"), /from OTP to ROM/);
});
