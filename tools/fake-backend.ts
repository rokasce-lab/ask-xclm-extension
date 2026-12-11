/**
 * A stand-in for the local chat API (xclm_mcp.chat_api), for building and
 * testing the panel without it. It speaks the same contract: GET /healthz and
 * POST /chat streaming server-sent events, with CORS for the extension origin
 * only. It calls nothing: every answer is canned.
 *
 * Run: npm run fake-backend   (PORT=8770 by default; DELAY_MS=400 between events)
 *
 * Questions containing "error" get an error event; "slow" makes it slower, to try Stop.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { manifestExtensionId } from "./extension-id.ts";

export interface FakeBackendOptions {
  /** Pause between streamed events, in ms. */
  delayMs?: number;
  /** Called with each /chat request body, e.g. to log or assert on it. */
  onChat?: (body: ChatBody) => void;
}

export interface ChatBody {
  messages: { role: string; content: string }[];
  contract: string | null;
}

const CLM_VIEW = "https://uatna11.springcm.com/atlas/documents/view?aid=29879&id=";
const DOCUMENT_NUMBER = "D-00009736";
const ALL_CONTRACTS = [
  { number: "D-00009736", id: "a68e5ded-f503-f011-a140-9440c98d8e91", name: "Master Services Agreement — Acme Corp", ends: "31 March 2027" },
  { number: "D-00010412", id: "0f4c1b2a-7d3e-4c55-9a61-2b8e5c7d9f10", name: "Software Licence — Globex", ends: "30 June 2027" },
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cors(req: IncomingMessage, res: ServerResponse, origin: string): void {
  if (req.headers.origin === origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function parseChat(text: string): ChatBody | null {
  try {
    const body = JSON.parse(text) as ChatBody;
    if (!Array.isArray(body.messages) || body.messages.length === 0) return null;
    if (body.contract !== null && typeof body.contract !== "string") return null;
    return body;
  } catch {
    return null;
  }
}

function contractAnswer(id: string): string[] {
  const link = `[${DOCUMENT_NUMBER}](${CLM_VIEW}${id})`;
  return [
    `**${DOCUMENT_NUMBER}** (Master Services Agreement — Acme Corp) `,
    "expires on **31 March 2027**.\n\n",
    "- **Auto-renewal:** yes, for successive one-year terms\n",
    "- **Notice to stop renewal:** 90 days before expiry\n\n",
    `See ${link} in CLM.`,
  ];
}

function allContractsAnswer(): string[] {
  return [
    "Two contracts expire in 2027:\n\n",
    "| Contract | Name | Expires |\n|---|---|---|\n",
    ...ALL_CONTRACTS.map((c) => `| [${c.number}](${CLM_VIEW}${c.id}) | ${c.name} | ${c.ends} |\n`),
  ];
}

export function createFakeBackend(options: FakeBackendOptions = {}): Server {
  const origin = `chrome-extension://${manifestExtensionId()}`;
  const baseDelay = options.delayMs ?? 400;

  return createServer(async (req, res) => {
    cors(req, res, origin);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");

    if (req.method === "OPTIONS") {
      if (req.headers.origin === origin) {
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
        res.setHeader("Access-Control-Max-Age", "600");
      }
      res.writeHead(204).end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method !== "POST" || url.pathname !== "/chat") {
      res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not found" }));
      return;
    }

    const body = parseChat(await readBody(req));
    if (!body) {
      res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "bad request" }));
      return;
    }
    options.onChat?.(body);

    let closed = false;
    res.on("close", () => {
      closed = true;
    });
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });

    const question = body.messages[body.messages.length - 1]?.content.toLowerCase() ?? "";
    const delay = question.includes("slow") ? baseDelay * 5 : baseDelay;
    const send = async (event: string, data: unknown) => {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      await sleep(delay);
    };

    res.write(": fake backend\n\n");
    if (body.contract) {
      await send("contract", { id: body.contract, document_number: DOCUMENT_NUMBER, name: "Master Services Agreement — Acme Corp" });
    }
    const tool = body.contract ? "get_contract" : "search_contracts";
    await send("tool", { name: tool, status: "started" });
    if (question.includes("error")) {
      await send("tool", { name: tool, status: "error" });
      await send("error", { message: "The fake backend failed on purpose (your question mentioned “error”)." });
      res.end();
      return;
    }
    await send("tool", { name: tool, status: "done" });
    for (const delta of body.contract ? contractAnswer(body.contract) : allContractsAnswer()) {
      await send("text", { delta });
    }
    await send("done", { credits: 0.04 });
    res.end();
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8770);
  const delayMs = Number(process.env.DELAY_MS ?? 400);
  const server = createFakeBackend({
    delayMs,
    onChat: (body) => console.log(`POST /chat contract=${JSON.stringify(body.contract)} messages=${body.messages.length}`),
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Fake xCLM chat backend on http://127.0.0.1:${port} (CORS: chrome-extension://${manifestExtensionId()})`);
  });
}
