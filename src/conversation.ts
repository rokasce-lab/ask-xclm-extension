/**
 * The conversation and the contract selection, kept in memory only: answers
 * contain contract data, so nothing here is ever persisted. Pure logic, no DOM.
 */
import type { ChatMessage, ChatRequest } from "./api";

export class Conversation {
  private history: ChatMessage[] = [];

  get messages(): readonly ChatMessage[] {
    return this.history;
  }

  /** Adds the user's question and returns the request body to send. */
  ask(question: string, contract: string | null): ChatRequest {
    this.history.push({ role: "user", content: question });
    return { messages: this.history.map((m) => ({ ...m })), contract };
  }

  /**
   * Records how an answer ended. A non-empty (possibly partial) answer is kept
   * as the assistant turn; an empty one drops the unanswered question, so the
   * history the backend sees always alternates user, assistant, user.
   */
  finish(answer: string): void {
    const last = this.history[this.history.length - 1];
    if (last?.role !== "user") return;
    if (answer.trim()) this.history.push({ role: "assistant", content: answer });
    else this.history.pop();
  }

  clear(): void {
    this.history = [];
  }
}

/** Which contract questions go to: the open one unless the user dismissed it. */
export class ContractSelection {
  private openId: string | null = null;
  private dismissedId: string | null = null;
  private readonly documentNumbers = new Map<string, string>();

  /** Updates the open contract from the active tab. Returns true when it changed. */
  setOpen(id: string | null): boolean {
    if (id === this.openId) return false;
    this.openId = id;
    // Dismissal applies to the contract it was made on; a newly opened one shows again.
    if (id !== this.dismissedId) this.dismissedId = null;
    return true;
  }

  dismiss(): void {
    this.dismissedId = this.openId;
  }

  learn(id: string, documentNumber: string): void {
    this.documentNumbers.set(id.toLowerCase(), documentNumber);
  }

  /** The contract to send: the open, non-dismissed contract id, or null for all contracts. */
  get target(): string | null {
    return this.openId !== null && this.openId !== this.dismissedId ? this.openId : null;
  }

  /** Chip text, or null when there is no chip. */
  get chipLabel(): string | null {
    const id = this.target;
    if (id === null) return null;
    const number = this.documentNumbers.get(id);
    return number ? `Asking about ${number}` : "This contract";
  }
}

const TOOL_LABELS: Record<string, string> = {
  get_contract: "Looking up the contract…",
  get_document: "Looking up the contract…",
  search_contracts: "Searching contracts…",
  search_documents: "Searching contracts…",
  list_contracts: "Listing contracts…",
  get_contract_text: "Reading the contract…",
};

/** The quiet status line shown while a backend tool runs. */
export function toolStatusLabel(name: string): string {
  return TOOL_LABELS[name] ?? `Looking things up (${name.replace(/_/g, " ")})…`;
}
