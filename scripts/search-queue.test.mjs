import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { createSearchQueue } from "../lib/search-queue.ts";
import { readSearchEvents } from "../lib/search-events.ts";
import { streamSearch } from "../lib/search-stream.ts";

const limits = { active: 12, requests: 500, perSource: 2, custom: 2, travel: 4 };

test("100 de căutări cu cinci surse intră în coadă și se termină", async () => {
  const queue = createSearchQueue(limits);
  const gate = Promise.withResolvers();
  const controller = new AbortController();
  const sources = ["emag", "altex", "flanco", "evomag", "pcgarage"];
  let active = 0;
  let peak = 0;
  const order = new Map(sources.map(source => [source, []]));
  const jobs = Array.from({ length: 100 }, (_, index) => Promise.all(sources.map(source => {
    const release = queue.reserve();
    assert.ok(release);
    return queue.schedule(source, "live", controller.signal, async () => {
      active++;
      peak = Math.max(peak, active);
      order.get(source).push(index);
      await gate.promise;
      active--;
    }).finally(release);
  })));
  await tick();
  assert.equal(peak, 10);
  assert.equal(queue.reserve(), null);
  gate.resolve();
  await Promise.all(jobs);
  assert.equal(peak, 10);
  assert.ok(queue.reserve());
  for (const indices of order.values()) assert.deepEqual(indices, Array.from({ length: 100 }, (_, i) => i));
});

test("folosește locurile libere pentru alte surse și respectă limitele de tip", async () => {
  const queue = createSearchQueue({ ...limits, active: 4, perSource: 1, custom: 1, travel: 1 });
  const gates = Array.from({ length: 7 }, () => Promise.withResolvers());
  const launched = [];
  const signal = new AbortController().signal;
  const run = (index, source, kind) => queue.schedule(source, kind, signal, () => {
    launched.push(index);
    return gates[index].promise;
  });
  const jobs = [
    run(0, "emag", "live"), run(1, "emag", "live"), run(2, "custom-a", "custom"), run(3, "custom-b", "custom"),
    run(4, "airbnb", "travel"), run(5, "booking", "travel"), run(6, "altex", "live"),
  ];
  await tick();
  assert.deepEqual(launched, [0, 2, 4, 6]);
  gates[0].resolve();
  gates[2].resolve();
  gates[4].resolve();
  await tick();
  assert.deepEqual(launched, [0, 2, 4, 6, 1, 3, 5]);
  gates.forEach(gate => gate.resolve());
  await Promise.all(jobs);
});

test("anularea elimină lucrările în așteptare și păstrează locul activ până se oprește colectorul", async () => {
  const queue = createSearchQueue({ ...limits, active: 1 });
  const active = new AbortController();
  const pending = new AbortController();
  const gate = Promise.withResolvers();
  const running = queue.schedule("emag", "live", active.signal, () => gate.promise);
  const rejected = assert.rejects(
    queue.schedule("emag", "live", pending.signal, async () => assert.fail("Lucrarea anulată a pornit")),
    { name: "AbortError" },
  );
  let ran = false;
  const next = queue.schedule("altex", "live", new AbortController().signal, async () => { ran = true; });
  await tick();
  pending.abort();
  active.abort();
  await rejected;
  assert.equal(ran, false);
  gate.resolve();
  await Promise.all([running, next]);
  assert.equal(ran, true);
});

test("fluxul trimite etapele și rezultatul, iar anularea eliberează abonamentul", async () => {
  const result = Promise.withResolvers();
  let send;
  let released = 0;
  let unsubscribed = 0;
  const response = streamSearch(new AbortController().signal, result.promise, publish => {
    send = publish;
    send({ type: "queued" });
    return () => { unsubscribed++; };
  }, () => { released++; });
  const frames = readSearchEvents(response.body);
  assert.deepEqual((await frames.next()).value, { type: "queued" });
  send({ type: "started" });
  assert.deepEqual((await frames.next()).value, { type: "started" });
  result.resolve({ source: "emag", offers: [], checkedPages: 0 });
  assert.equal((await frames.next()).value.type, "result");
  assert.equal((await frames.next()).done, true);
  assert.equal(released, 1);
  assert.equal(unsubscribed, 1);

  const pending = Promise.withResolvers();
  const cancelled = streamSearch(new AbortController().signal, pending.promise, publish => {
    publish({ type: "queued" });
    return () => { unsubscribed++; };
  }, () => { released++; });
  await cancelled.body.cancel();
  pending.reject(new Error("Cererea a fost anulată."));
  await tick();
  assert.equal(released, 2);
  assert.equal(unsubscribed, 2);
});
