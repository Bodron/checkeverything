import type { LiveSourceResult } from "./catalog-types";
import type { SearchEvent } from "./search-events";

export const searchFailedMessage = "Sursa nu a putut fi verificată acum.";

export function streamSearch(
  signal: AbortSignal,
  result: Promise<LiveSourceResult>,
  subscribe: (send: (event: SearchEvent) => void) => () => void,
  release: () => void,
) {
  const encoder = new TextEncoder();
  let finish = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      const send = (event: SearchEvent) => {
        if (closed) return;
        if ((event.type === "heartbeat" || event.type === "progress") && (controller.desiredSize ?? 0) < 0) return;
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      const heartbeat = setInterval(() => send({ type: "heartbeat" }), 15_000);
      finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        signal.removeEventListener("abort", finish);
        unsubscribe();
        release();
        try { controller.close(); } catch { /* The reader may already have cancelled. */ }
      };
      unsubscribe = subscribe(send);
      signal.addEventListener("abort", finish, { once: true });
      if (signal.aborted) finish();
      void result.then(
        data => send({ type: "result", result: data }),
        () => send({ type: "error", error: searchFailedMessage }),
      ).finally(finish);
    },
    cancel() { finish(); },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}
