import { describe, expect, it } from "vitest";
import { SseParser, isAbortError, readChatStream, toChatEvent, type ChatEvent } from "../src/sse";

function streamOf(chunks: string[], { close = true } = {}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (close) controller.close();
    },
  });
}

async function collect(chunks: string[]): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  await readChatStream(streamOf(chunks), (event) => events.push(event));
  return events;
}

describe("SseParser", () => {
  it("parses one event", () => {
    expect(new SseParser().feed('event: text\ndata: {"delta":"Hi"}\n\n')).toEqual([{ event: "text", data: '{"delta":"Hi"}' }]);
  });

  it("parses several events in one chunk", () => {
    const events = new SseParser().feed("event: a\ndata: 1\n\nevent: b\ndata: 2\n\n");
    expect(events).toEqual([
      { event: "a", data: "1" },
      { event: "b", data: "2" },
    ]);
  });

  it("parses an event split across chunks at every position", () => {
    const text = 'event: text\ndata: {"delta":"split"}\n\n';
    for (let i = 1; i < text.length; i++) {
      const parser = new SseParser();
      const events = [...parser.feed(text.slice(0, i)), ...parser.feed(text.slice(i))];
      expect(events, `split at ${i}`).toEqual([{ event: "text", data: '{"delta":"split"}' }]);
    }
  });

  it("handles CRLF and CR line endings, including CRLF split across chunks", () => {
    const parser = new SseParser();
    const events = [...parser.feed("event: a\r\ndata: 1\r"), ...parser.feed("\n\r\nevent: b\rdata: 2\r\r")];
    expect(events).toEqual([
      { event: "a", data: "1" },
      { event: "b", data: "2" },
    ]);
  });

  it("joins multiple data lines, skips comments and defaults the event name", () => {
    const events = new SseParser().feed(": keep-alive\ndata: line one\ndata:line two\n\n");
    expect(events).toEqual([{ event: "message", data: "line one\nline two" }]);
  });

  it("does not dispatch an event without data or an unterminated one", () => {
    const parser = new SseParser();
    expect(parser.feed("event: lonely\n\n")).toEqual([]);
    expect(parser.feed("event: text\ndata: {}")).toEqual([]);
    expect(parser.end()).toEqual([]);
  });
});

describe("toChatEvent", () => {
  it("maps every event type", () => {
    expect(toChatEvent({ event: "contract", data: '{"id":"x","document_number":"D-00009736","name":"MSA"}' })).toEqual({
      type: "contract",
      id: "x",
      documentNumber: "D-00009736",
      name: "MSA",
    });
    expect(toChatEvent({ event: "text", data: '{"delta":"a"}' })).toEqual({ type: "text", delta: "a" });
    expect(toChatEvent({ event: "tool", data: '{"name":"get_contract","status":"started"}' })).toEqual({
      type: "tool",
      name: "get_contract",
      status: "started",
    });
    expect(toChatEvent({ event: "done", data: '{"credits":0.04}' })).toEqual({ type: "done", credits: 0.04 });
    expect(toChatEvent({ event: "done", data: "{}" })).toEqual({ type: "done", credits: null });
    expect(toChatEvent({ event: "error", data: '{"message":"Boom"}' })).toEqual({ type: "error", message: "Boom" });
  });

  it("ignores unknown event types", () => {
    expect(toChatEvent({ event: "ping", data: "{}" })).toBeNull();
  });

  it("turns malformed data into an error event", () => {
    expect(toChatEvent({ event: "text", data: "not json" })).toMatchObject({ type: "error" });
    expect(toChatEvent({ event: "text", data: '{"delta":5}' })).toMatchObject({ type: "error" });
    expect(toChatEvent({ event: "tool", data: '{"name":"x","status":"weird"}' })).toMatchObject({ type: "error" });
    expect(toChatEvent({ event: "contract", data: "[]" })).toMatchObject({ type: "error" });
  });
});

describe("readChatStream", () => {
  it("decodes a full answer split across arbitrary chunks", async () => {
    const events = await collect([
      'event: contract\ndata: {"id":"x","document_number":"D-1","na',
      'me":"MSA"}\n\nevent: tool\ndata: {"name":"get_contract","status":"started"}\n\nevent: tool\ndata: {"name":"get_contract","status":"done"}\n',
      '\nevent: text\ndata: {"delta":"Expires "}\n\nevent: text\ndata: {"delta":"2027."}\n\nevent: done\ndata: {"credits":0.04}\n\n',
    ]);
    expect(events.map((e) => e.type)).toEqual(["contract", "tool", "tool", "text", "text", "done"]);
    expect(
      events
        .filter((e) => e.type === "text")
        .map((e) => e.delta)
        .join(""),
    ).toBe("Expires 2027.");
  });

  it("decodes UTF-8 split inside a character", async () => {
    const bytes = new TextEncoder().encode('event: text\ndata: {"delta":"€ — ✓"}\n\n');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    const events: ChatEvent[] = [];
    await readChatStream(stream, (e) => events.push(e));
    expect(events).toEqual([{ type: "text", delta: "€ — ✓" }]);
  });

  it("passes an error event through", async () => {
    const events = await collect(['event: text\ndata: {"delta":"Partial"}\n\nevent: error\ndata: {"message":"Lookup failed"}\n\n']);
    expect(events).toEqual([
      { type: "text", delta: "Partial" },
      { type: "error", message: "Lookup failed" },
    ]);
  });

  it("rejects with an AbortError when aborted mid-stream, and stops delivering events", async () => {
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: text\ndata: {"delta":"first"}\n\n'));
        // Never closes: like a backend still thinking.
      },
      cancel() {
        cancelled = true;
      },
    });
    const controller = new AbortController();
    const events: ChatEvent[] = [];
    const reading = readChatStream(
      stream,
      (event) => {
        events.push(event);
        controller.abort();
      },
      controller.signal,
    );
    const error = await reading.catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(cancelled).toBe(true);
    expect(events).toEqual([{ type: "text", delta: "first" }]);
  });

  it("rejects at once when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await readChatStream(streamOf(['event: text\ndata: {"delta":"x"}\n\n']), () => {}, controller.signal).catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
  });
});
