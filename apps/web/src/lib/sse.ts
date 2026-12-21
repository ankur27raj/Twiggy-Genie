/**
 * Native fetch()-based SSE consumer strictly for streaming endpoints
 * (POST /chat/stream and GET /api/orders/:id/stream).
 * Supports Authorization: Bearer headers (unlike EventSource) and AbortController cancellation.
 */
export interface SseEvent {
  event: string;
  data: unknown;
}

export async function streamSse(
  url: string,
  options: {
    method?: "GET" | "POST";
    token?: string | null;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
    signal?: AbortSignal;
    onEvent: (ev: SseEvent) => void;
  }
): Promise<void> {
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers ?? {}),
      Accept: "text/event-stream",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const json = (await response.json()) as {
        detail?: string;
        error?: { message?: string };
      };
      message = json.detail ?? json.error?.message ?? message;
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error("Streaming response body is unavailable.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const flushBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let parsed: unknown = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // leave as raw string
    }
    options.onEvent({ event: eventName, data: parsed });
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.indexOf("\n\n");
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      if (block.trim()) {
        flushBlock(block);
      }
      sepIdx = buffer.indexOf("\n\n");
    }
  }

  if (buffer.trim()) {
    flushBlock(buffer);
  }
}
