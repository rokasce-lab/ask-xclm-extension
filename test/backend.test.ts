import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BACKEND_URL, BackendError, checkHealth, streamChat } from "../src/api";
import { isAbortError, type ChatEvent } from "../src/sse";
import { createFakeBackend, type ChatBody } from "../tools/fake-backend.ts";
import { extensionIdFromKey, manifestExtensionId } from "../tools/extension-id.ts";

const CONTRACT = "a68e5ded-f503-f011-a140-9440c98d8e91";
const ORIGIN = `chrome-extension://${manifestExtensionId()}`;

let server: Server;
let base: string;
const received: ChatBody[] = [];

/** fetch that sends the panel's BACKEND_URL requests to the in-process fake backend instead. */
const toFake: typeof fetch = (input, init) => fetch(String(input).replace(BACKEND_URL, base), init);

beforeAll(async () => {
  server = createFakeBackend({ delayMs: 1, onChat: (body) => received.push(body) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

describe("extension id", () => {
  it("is derived from the manifest key the way Chrome does it", () => {
    expect(manifestExtensionId()).toMatch(/^[a-p]{32}$/);
    // sha256 of no bytes starts e3b0c44298fc1c149afbf4c8996fb924; each hex digit 0-f maps to a-p.
    expect(extensionIdFromKey("")).toBe("odlameecjipmbmbejkplpemijjgpljce");
    expect(manifestExtensionId()).toBe("fobafdffdjaidjgoefpolanjjjobkphc");
  });
});

describe("fake backend + api client", () => {
  it("answers /healthz", async () => {
    expect(await checkHealth(toFake)).toBe(true);
  });

  it("reports the backend down when nothing listens", async () => {
    const refused: typeof fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await checkHealth(refused)).toBe(false);
  });

  it("allows only the extension origin in CORS", async () => {
    const allowed = await fetch(`${base}/chat`, {
      method: "OPTIONS",
      headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(allowed.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("content-type");
    const other = await fetch(`${base}/healthz`, { headers: { Origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("streams every event type for a contract question", async () => {
    const events: ChatEvent[] = [];
    await streamChat(
      { messages: [{ role: "user", content: "When does this contract expire, and does it renew automatically?" }], contract: CONTRACT },
      (e) => events.push(e),
      new AbortController().signal,
      toFake,
    );
    expect(received.at(-1)?.contract).toBe(CONTRACT);
    expect(events[0]).toMatchObject({ type: "contract", id: CONTRACT, documentNumber: "D-00009736" });
    expect(events.filter((e) => e.type === "tool").map((e) => e.type === "tool" && e.status)).toEqual(["started", "done"]);
    const text = events.map((e) => (e.type === "text" ? e.delta : "")).join("");
    expect(text).toContain(`[D-00009736](https://uatna11.springcm.com/atlas/documents/view?aid=29879&id=${CONTRACT})`);
    expect(events.at(-1)).toEqual({ type: "done" });
  });

  it("sends contract null and gets no contract event when asking about all contracts", async () => {
    const events: ChatEvent[] = [];
    await streamChat(
      { messages: [{ role: "user", content: "Which contracts expire in 2027?" }], contract: null },
      (e) => events.push(e),
      new AbortController().signal,
      toFake,
    );
    expect(received.at(-1)?.contract).toBeNull();
    expect(events.some((e) => e.type === "contract")).toBe(false);
  });

  it("delivers the error event", async () => {
    const events: ChatEvent[] = [];
    await streamChat({ messages: [{ role: "user", content: "show an error" }], contract: null }, (e) => events.push(e), new AbortController().signal, toFake);
    expect(events.at(-1)).toMatchObject({ type: "error" });
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    const error = await streamChat(
      { messages: [{ role: "user", content: "slow question" }], contract: null },
      () => controller.abort(),
      controller.signal,
      toFake,
    ).catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
  });

  it("raises a BackendError when the stream ends without done or error, after delivering the partial text", async () => {
    const truncated: typeof fetch = () =>
      Promise.resolve(new Response('event: text\ndata: {"delta":"The contract expires"}\n\n', { headers: { "Content-Type": "text/event-stream" } }));
    const events: ChatEvent[] = [];
    const error = await streamChat({ messages: [{ role: "user", content: "x" }], contract: null }, (e) => events.push(e), new AbortController().signal, truncated).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackendError);
    expect((error as BackendError).message).toBe("The answer was cut off.");
    expect(events).toEqual([{ type: "text", delta: "The contract expires" }]);
  });

  it("raises a BackendError for an HTTP failure or an unreachable backend", async () => {
    const notFound: typeof fetch = (_input, init) => fetch(`${base}/nope`, init);
    await expect(streamChat({ messages: [{ role: "user", content: "x" }], contract: null }, () => {}, new AbortController().signal, notFound)).rejects.toBeInstanceOf(BackendError);
    const refused: typeof fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    await expect(streamChat({ messages: [{ role: "user", content: "x" }], contract: null }, () => {}, new AbortController().signal, refused)).rejects.toBeInstanceOf(BackendError);
  });
});
