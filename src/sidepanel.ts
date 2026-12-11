/**
 * The side panel: chat UI for the local backend. The open contract comes only
 * from the active tab's address; the CLM page itself is never read or changed.
 * The conversation lives in this page's memory and is gone when it closes.
 */
import { BACKEND_START_COMMAND, BackendError, checkHealth, streamChat } from "./api";
import { contractIdFromUrl } from "./contract";
import { Conversation, ContractSelection, toolStatusLabel } from "./conversation";
import { renderMarkdown } from "./markdown";
import { isAbortError, type ChatEvent } from "./sse";

function $<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

const ui = {
  messages: $<HTMLElement>("messages"),
  empty: $<HTMLElement>("empty"),
  form: $<HTMLFormElement>("form"),
  input: $<HTMLTextAreaElement>("input"),
  send: $<HTMLButtonElement>("send"),
  stop: $<HTMLButtonElement>("stop"),
  newChat: $<HTMLButtonElement>("new-chat"),
  status: $<HTMLElement>("status"),
  chip: $<HTMLElement>("chip"),
  chipLabel: $<HTMLElement>("chip-label"),
  chipClear: $<HTMLButtonElement>("chip-clear"),
  backendDown: $<HTMLElement>("backend-down"),
  startCommand: $<HTMLElement>("start-command"),
  retryHealth: $<HTMLButtonElement>("retry-health"),
};

const conversation = new Conversation();
const selection = new ContractSelection();
let controller: AbortController | null = null;
let generation = 0;
let backendUp = true;

// ---- contract chip -------------------------------------------------------

function renderChip(): void {
  const label = selection.chipLabel;
  ui.chip.hidden = label === null;
  ui.chipLabel.textContent = label ?? "";
}

function setOpenFromUrl(url: string | undefined): void {
  if (selection.setOpen(contractIdFromUrl(url))) renderChip();
}

async function trackActiveTab(): Promise<void> {
  const { id: windowId } = await chrome.windows.getCurrent();
  const refresh = async () => {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    setOpenFromUrl(tab?.url);
  };
  chrome.tabs.onActivated.addListener((info) => {
    if (info.windowId === windowId) refresh().catch(console.error);
  });
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (changeInfo.url !== undefined && tab.active && tab.windowId === windowId) setOpenFromUrl(changeInfo.url);
  });
  await refresh();
}

ui.chipClear.addEventListener("click", () => {
  selection.dismiss();
  renderChip();
  ui.input.focus();
});

// ---- backend health ------------------------------------------------------

let healthTimer: ReturnType<typeof setTimeout> | undefined;

async function refreshHealth(): Promise<void> {
  clearTimeout(healthTimer);
  backendUp = await checkHealth();
  ui.backendDown.hidden = backendUp;
  updateControls();
  // Recheck soon while down so the banner clears once it is started.
  healthTimer = setTimeout(() => refreshHealth().catch(console.error), backendUp ? 30_000 : 4_000);
}

ui.startCommand.textContent = BACKEND_START_COMMAND;
ui.retryHealth.addEventListener("click", () => refreshHealth().catch(console.error));

// ---- messages ------------------------------------------------------------

function append(className: string): HTMLElement {
  ui.empty.hidden = true;
  const element = document.createElement("div");
  element.className = `msg ${className}`;
  ui.messages.append(element);
  return element;
}

function scrollToEnd(): void {
  ui.messages.scrollTop = ui.messages.scrollHeight;
}

function showError(message: string): void {
  append("error").textContent = message;
  scrollToEnd();
}

function showStatus(text: string | null): void {
  ui.status.hidden = text === null;
  ui.status.textContent = text ?? "";
}

function updateControls(): void {
  const busy = controller !== null;
  ui.send.hidden = busy;
  ui.stop.hidden = !busy;
  ui.send.disabled = !backendUp || ui.input.value.trim() === "";
}

// ---- asking --------------------------------------------------------------

async function ask(question: string): Promise<void> {
  const myGeneration = ++generation;
  const request = conversation.ask(question, selection.target);
  append("user").textContent = question;
  const answerElement = append("assistant");
  scrollToEnd();

  controller = new AbortController();
  const signal = controller.signal;
  updateControls();

  let answer = "";
  let renderQueued = false;
  const runningTools = new Set<string>();
  const render = () => {
    renderQueued = false;
    answerElement.innerHTML = renderMarkdown(answer);
    scrollToEnd();
  };

  const onEvent = (event: ChatEvent) => {
    if (myGeneration !== generation) return;
    switch (event.type) {
      case "contract":
        selection.learn(event.id, event.documentNumber);
        renderChip();
        break;
      case "text":
        answer += event.delta;
        if (!renderQueued) {
          renderQueued = true;
          requestAnimationFrame(render);
        }
        break;
      case "tool":
        if (event.status === "started") {
          runningTools.add(event.name);
          showStatus(toolStatusLabel(event.name));
        } else {
          runningTools.delete(event.name);
          const [still] = runningTools;
          showStatus(still === undefined ? null : toolStatusLabel(still));
        }
        break;
      case "done":
        if (event.credits !== null) {
          const note = document.createElement("div");
          note.className = "note";
          note.textContent = `${event.credits} credits`;
          answerElement.after(note);
        }
        break;
      case "error":
        showError(event.message);
        break;
    }
  };

  try {
    await streamChat(request, onEvent, signal);
  } catch (error) {
    if (myGeneration !== generation) return;
    if (isAbortError(error) || signal.aborted) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = "Stopped.";
      answerElement.after(note);
    } else {
      showError(error instanceof BackendError ? error.message : `Something went wrong: ${String(error)}`);
      if (error instanceof BackendError) refreshHealth().catch(console.error);
    }
  } finally {
    if (myGeneration === generation) {
      render();
      if (!answer) answerElement.remove();
      conversation.finish(answer);
      controller = null;
      showStatus(null);
      updateControls();
    }
  }
}

function submit(): void {
  const question = ui.input.value.trim();
  if (!question || controller !== null || !backendUp) return;
  ui.input.value = "";
  ask(question).catch((error) => showError(String(error)));
}

ui.form.addEventListener("submit", (event) => {
  event.preventDefault();
  submit();
});

ui.input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    submit();
  }
});
ui.input.addEventListener("input", updateControls);

ui.stop.addEventListener("click", () => controller?.abort());

ui.newChat.addEventListener("click", () => {
  generation++;
  controller?.abort();
  controller = null;
  conversation.clear();
  ui.messages.replaceChildren(ui.empty);
  ui.empty.hidden = false;
  showStatus(null);
  updateControls();
  ui.input.focus();
});

// ---- start ---------------------------------------------------------------

renderChip();
updateControls();
refreshHealth().catch(console.error);
trackActiveTab().catch(console.error);
ui.input.focus();
