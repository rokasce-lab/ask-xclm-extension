/** The local chat backend: the only service the extension talks to. */
import { readChatStream, type ChatEvent } from "./sse";

export const BACKEND_URL = "http://127.0.0.1:8770";
export const BACKEND_START_COMMAND = "uv run python -m xclm_mcp.chat_api";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  contract: string | null;
}

/** True when GET /healthz answers {"ok": true}. Never throws. */
export async function checkHealth(fetchImpl: typeof fetch = fetch, timeoutMs = 3000): Promise<boolean> {
  try {
    const response = await fetchImpl(`${BACKEND_URL}/healthz`, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && (body as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}

export class BackendError extends Error {}

/**
 * POSTs the conversation to /chat and streams the answer's events. Rejects
 * with an AbortError when stopped, or a BackendError when the request fails.
 */
export async function streamChat(
  request: ChatRequest,
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  let response: Response;
  try {
    response = await fetchImpl(`${BACKEND_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify(request),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new BackendError("Could not reach the backend. Is it running?");
  }
  if (!response.ok || !response.body) {
    throw new BackendError(`The backend answered ${response.status} ${response.statusText}`.trim() + ".");
  }
  let finished = false;
  try {
    await readChatStream(
      response.body,
      (event) => {
        if (event.type === "done" || event.type === "error") finished = true;
        onEvent(event);
      },
      signal,
    );
  } catch (error) {
    if (signal.aborted) throw error;
    throw new BackendError("The connection to the backend was lost.");
  }
  if (!finished) throw new BackendError("The answer was cut off.");
}
