/**
 * Server-sent events over fetch: EventSource cannot POST, so /chat is read
 * with a stream reader and parsed here. Pure apart from the stream it is given.
 */

export interface RawSseEvent {
  event: string;
  data: string;
}

/**
 * Incremental parser for the text/event-stream format. Feed it text in any
 * chunking; it returns the events completed by that chunk.
 */
export class SseParser {
  private buffer = "";
  private eventName = "";
  private dataLines: string[] = [];
  private pendingCr = false;

  feed(chunk: string): RawSseEvent[] {
    let text = chunk;
    // A CR that ended the previous chunk may be the first half of a CRLF.
    if (this.pendingCr && text.startsWith("\n")) text = text.slice(1);
    this.pendingCr = false;
    this.buffer += text;

    const events: RawSseEvent[] = [];
    const lineEnd = /\r\n|\r|\n/g;
    let start = 0;
    let match: RegExpExecArray | null;
    while ((match = lineEnd.exec(this.buffer)) !== null) {
      // A lone CR at the very end might be followed by LF in the next chunk.
      if (match[0] === "\r" && match.index === this.buffer.length - 1) {
        this.pendingCr = true;
      }
      const event = this.line(this.buffer.slice(start, match.index));
      if (event) events.push(event);
      start = match.index + match[0].length;
    }
    this.buffer = this.buffer.slice(start);
    return events;
  }

  /** Call when the stream ends; an unterminated final event is discarded, per the SSE spec. */
  end(): RawSseEvent[] {
    this.buffer = "";
    this.eventName = "";
    this.dataLines = [];
    this.pendingCr = false;
    return [];
  }

  private line(line: string): RawSseEvent | null {
    if (line === "") return this.dispatch();
    if (line.startsWith(":")) return null; // comment / keep-alive
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.eventName = value;
    else if (field === "data") this.dataLines.push(value);
    // id and retry are irrelevant here: the stream is never reconnected.
    return null;
  }

  private dispatch(): RawSseEvent | null {
    const hasData = this.dataLines.length > 0;
    const event = { event: this.eventName || "message", data: this.dataLines.join("\n") };
    this.eventName = "";
    this.dataLines = [];
    return hasData ? event : null;
  }
}

/** The events the chat backend sends, validated from their JSON data. */
export type ChatEvent =
  | { type: "contract"; id: string; documentNumber: string; name: string }
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; status: "started" | "done" | "error" }
  | { type: "done"; credits: number | null }
  | { type: "error"; message: string };

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Turns a raw SSE event into a typed chat event. Unknown event types return
 * null and are ignored; known types with malformed data become error events.
 */
export function toChatEvent(raw: RawSseEvent): ChatEvent | null {
  const known = ["contract", "text", "tool", "done", "error"];
  if (!known.includes(raw.event)) return null;
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw.data);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
    data = parsed as Record<string, unknown>;
  } catch {
    return { type: "error", message: `The backend sent a malformed ${raw.event} event.` };
  }
  switch (raw.event) {
    case "contract": {
      const id = str(data.id);
      const documentNumber = str(data.document_number);
      if (id === null || documentNumber === null) break;
      return { type: "contract", id, documentNumber, name: str(data.name) ?? "" };
    }
    case "text": {
      const delta = str(data.delta);
      if (delta === null) break;
      return { type: "text", delta };
    }
    case "tool": {
      const name = str(data.name);
      const status = data.status;
      if (name === null || (status !== "started" && status !== "done" && status !== "error")) break;
      return { type: "tool", name, status };
    }
    case "done":
      return { type: "done", credits: typeof data.credits === "number" ? data.credits : null };
    case "error":
      return { type: "error", message: str(data.message) ?? "The backend reported an error." };
  }
  return { type: "error", message: `The backend sent a malformed ${raw.event} event.` };
}

/**
 * Reads a text/event-stream body to the end, calling onEvent for each chat
 * event. Rejects with an AbortError when the signal aborts.
 */
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (;;) {
      if (signal?.aborted) throw abortError();
      const { done, value } = await reader.read();
      if (signal?.aborted) throw abortError();
      const events = done ? [...parser.feed(decoder.decode()), ...parser.end()] : parser.feed(decoder.decode(value, { stream: true }));
      for (const raw of events) {
        const event = toChatEvent(raw);
        if (event) onEvent(event);
      }
      if (done) return;
    }
  } finally {
    signal?.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}

export function abortError(): DOMException {
  return new DOMException("The request was stopped.", "AbortError");
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
