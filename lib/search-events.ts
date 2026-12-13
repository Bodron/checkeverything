import type { LiveSourceResult } from "./catalog-types";

export type SearchEvent =
  | { type: "queued" | "started" | "heartbeat" }
  | { type: "progress" | "result"; result: LiveSourceResult }
  | { type: "error"; error: string };

export async function* readSearchEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SearchEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      if (done) break;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as SearchEvent;
    }
    if (buffer.trim()) yield JSON.parse(buffer) as SearchEvent;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
