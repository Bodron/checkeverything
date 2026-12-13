const maxBytes = 4 * 1024 * 1024;

export class TravelMcpError extends Error {
  constructor(message, status) { super(message); this.name = "TravelMcpError"; this.status = status; }
}

// MCP endpoints may return JSON or SSE. Stop at our response, even if the SSE connection stays open.
export async function readMcpResponse(response, id) {
  const reader = response.body?.getReader();
  if (!reader) throw new TravelMcpError("Răspuns MCP gol.");
  const decoder = new TextDecoder();
  const streaming = response.headers.get("content-type")?.includes("text/event-stream");
  let buffer = "";
  let bytes = 0;
  function message(text) {
    let value;
    try { value = JSON.parse(text); } catch { return; }
    if (value.jsonrpc === "2.0" && (value.id === id || (value.id === null && value.error))) return value;
  }
  function consumeEvents() {
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? "";
    for (const event of events) {
      const data = event.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
      const value = message(data);
      if (value) return value;
    }
  }
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new TravelMcpError("Răspunsul MCP depășește limita acceptată.");
      buffer += decoder.decode(chunk.value, { stream: true });
      if (streaming) {
        const value = consumeEvents();
        if (value) return value;
      }
    }
    buffer += decoder.decode();
    const value = streaming ? (buffer += "\n\n", consumeEvents()) : message(buffer);
    if (!value) throw new TravelMcpError("Răspuns MCP invalid sau fără identificatorul cerut.");
    return value;
  } finally { await reader.cancel().catch(() => undefined); }
}

export function createTravelMcpClient(endpoint, signal, { fetchImpl = fetch, headers: extraHeaders = {} } = {}) {
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...extraHeaders };
  let sequence = 0;
  async function request(method, params, notification = false) {
    signal.throwIfAborted();
    const id = notification ? undefined : ++sequence;
    const response = await fetchImpl(endpoint, {
      method: "POST", headers: { ...headers }, signal, redirect: "error", cache: "no-store",
      body: JSON.stringify({ jsonrpc: "2.0", ...(id !== undefined ? { id } : {}), method, ...(params !== undefined ? { params } : {}) }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      // Do not include headers, credentials, response bodies or session identifiers in errors.
      throw new TravelMcpError(`Serviciul MCP a răspuns HTTP ${response.status}.`, response.status);
    }
    const sessionId = response.headers.get("mcp-session-id");
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;
    if (notification) { await response.body?.cancel().catch(() => undefined); return; }
    const value = await readMcpResponse(response, id);
    if (value.error) throw new TravelMcpError("Serviciul MCP a respins cererea.");
    return value.result;
  }
  return {
    async initialize() {
      const result = await request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "check-travel", version: "0.1.0" } });
      if (typeof result?.protocolVersion !== "string") throw new TravelMcpError("Inițializare MCP invalidă.");
      headers["MCP-Protocol-Version"] = result.protocolVersion;
      await request("notifications/initialized", undefined, true);
    },
    async tools() {
      const tools = [];
      let cursor;
      for (let page = 0; page < 10; page++) {
        const result = await request("tools/list", cursor ? { cursor } : {});
        if (!Array.isArray(result?.tools)) throw new TravelMcpError("Schema instrumentelor MCP nu este disponibilă.");
        tools.push(...result.tools);
        if (!result.nextCursor) return tools;
        cursor = result.nextCursor;
      }
      throw new TravelMcpError("Lista instrumentelor MCP nu a putut fi confirmată integral.");
    },
    call: (name, args) => request("tools/call", { name, arguments: args }),
  };
}
