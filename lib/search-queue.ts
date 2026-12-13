import type { Source } from "./catalog-types";

type SearchKind = "custom" | "live" | "travel";
type Limits = { active: number; requests: number; perSource: number; custom: number; travel: number };
type Pending = { source: Source; kind: SearchKind; start: () => void };

export const queueFullMessage = "Coada de căutări este plină. Încearcă din nou în câteva secunde.";

export function queueFullResponse() {
  return Response.json({ error: queueFullMessage }, { status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" } });
}

export function createSearchQueue(limits: Limits) {
  const pending: Pending[] = [];
  const sources = new Map<Source, number>();
  const kinds = { custom: 0, live: 0, travel: 0 };
  let active = 0;
  let requests = 0;

  function drain() {
    while (active < limits.active) {
      const index = pending.findIndex(({ source, kind }) =>
        (sources.get(source) ?? 0) < limits.perSource && (kind === "live" || kinds[kind] < limits[kind]));
      if (index === -1) return;
      const [job] = pending.splice(index, 1);
      active++;
      kinds[job.kind]++;
      sources.set(job.source, (sources.get(job.source) ?? 0) + 1);
      job.start();
    }
  }

  return {
    reserve() {
      if (requests >= limits.requests) return null;
      requests++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        requests--;
      };
    },

    schedule<T>(source: Source, kind: SearchKind, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
      return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const job: Pending = {
          source,
          kind,
          start() {
            signal.removeEventListener("abort", cancelQueued);
            void Promise.resolve().then(() => {
              signal.throwIfAborted();
              return work();
            }).then(resolve, reject).finally(() => {
              active--;
              kinds[kind]--;
              const remaining = (sources.get(source) ?? 1) - 1;
              if (remaining) sources.set(source, remaining);
              else sources.delete(source);
              drain();
            });
          },
        };
        function cancelQueued() {
          const index = pending.indexOf(job);
          if (index !== -1) pending.splice(index, 1);
          reject(signal.reason);
        }
        pending.push(job);
        signal.addEventListener("abort", cancelQueued, { once: true });
        drain();
      });
    },
  };
}

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const processState = globalThis as typeof globalThis & { poftaSearchQueue?: ReturnType<typeof createSearchQueue> };

export const searchQueue = processState.poftaSearchQueue ??= createSearchQueue({
  active: positiveInteger(process.env.SEARCH_MAX_ACTIVE, 12),
  requests: positiveInteger(process.env.SEARCH_MAX_REQUESTS, 500),
  perSource: positiveInteger(process.env.SEARCH_MAX_PER_SOURCE, 2),
  custom: positiveInteger(process.env.SEARCH_MAX_CUSTOM, 2),
  travel: positiveInteger(process.env.SEARCH_MAX_TRAVEL, 4),
});
