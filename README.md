# ask-xclm-extension

Ask xCLM: Chrome side panel chat for DocuSign CLM contracts (demo).

Open a contract in CLM (the sandbox at `https://uatna11.springcm.com`), open the
side panel, and ask questions such as "When does this contract expire, and does
it renew automatically?". Answers stream in as Markdown, cite contracts by
D-number, and link back to the contract's CLM page.

The extension is only the chat UI. A local backend (`xclm_mcp.chat_api`, in
another repo) does the work at `http://127.0.0.1:8770`. The extension talks to
nothing else: not CLM's API, not DocuSign, not any AI service.

## Screenshots

These show the real panel page, running in headless Chrome against the
[fake backend](#fake-backend). The panel was 400 px wide, as a side panel would
be. The active tab's address was mocked, so no CLM page was opened.

| Asking about the open contract | Tool status while answering |
|---|---|
| ![The contract chip says "Asking about D-00009736"; the answer gives the expiry date and renewal terms and links D-00009736 to its CLM page](docs/screenshots/contract-answer.png) | ![During a follow-up question the status line says "Looking up the contract…" and a Stop button replaces Send](docs/screenshots/contract-tool-status.png) |

| All contracts, after clearing the chip | Backend not running |
|---|---|
| ![No chip; the answer to "Which contracts expire in 2027?" is a table of two contracts with links to CLM](docs/screenshots/all-contracts.png) | ![A banner says "Backend not running" and shows the start command uv run python -m xclm_mcp.chat_api](docs/screenshots/backend-down.png) |

## Extension id

The manifest has a fixed `key`, so the id stays the same on every machine and
reload:

| | |
|---|---|
| Extension id | `fobafdffdjaidjgoefpolanjjjobkphc` |
| Origin | `chrome-extension://fobafdffdjaidjgoefpolanjjjobkphc` |

The backend's CORS must allow exactly that origin. To print it from the
manifest, run `npm run extension-id`. Chrome also shows the id on the
extension's card in `chrome://extensions`.

The private key matching the manifest `key` was discarded: it is only needed to
pack a `.crx` for distribution, which this demo doesn't do. Packing a `.crx`
would need a new key and so a new id.

## Build

You need Node.js 24.2 or newer.

```sh
npm install
npm run build        # type-checks, then builds the unpacked extension into dist/
```

Use `npm run dev` to rebuild on every change.

## Load it in Chrome

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose this repo's `dist/` folder.
3. Pin **Ask xCLM** to the toolbar if you want it visible.
4. Open a contract in CLM, then click the toolbar icon to open the side panel.

The panel only opens on `https://uatna11.springcm.com/*` tabs. After a rebuild,
click the reload icon on the extension's card.

## Run the backend

Start the real backend in the `xclm_mcp` repo:

```sh
uv run python -m xclm_mcp.chat_api
```

When it isn't running, the panel says "Backend not running" and shows that
command. It checks again every few seconds and when you click **Check again**.

### Fake backend

To build and test the panel without the real backend, run:

```sh
npm run fake-backend
```

It listens on `http://127.0.0.1:8770`, the same address and contract as the real
backend. It answers `GET /healthz`, and for `POST /chat` it streams a canned
answer that uses every event type: `contract` (only when a contract was sent),
`tool`, `text` and `done`. It logs each request's `contract` value, so you can
see whether a question went with a contract id or with `null`. It sends CORS
headers only for the extension origin, as the real backend does. A question
containing "error" gets an `error` event. A question containing "slow" streams
slowly, so you can try **Stop**. Set `PORT` or `DELAY_MS` to change the port or
the pause between events.

The fake backend calls nothing. Its answers contain links to CLM pages, as real
answers do.

## How it works

- **Open contract.** The panel reads the contract only from the active tab's
  address: the `id` parameter of a `/atlas/documents/view` page, which must be a
  UUID. It never injects scripts into CLM or reads the page. Other CLM pages
  (folders, search, workflows) have no open contract. The panel follows
  navigation within its tab. Each tab has its own panel: a contract link in an
  answer opens a new tab, where you reopen the panel and it starts with an
  empty conversation.
- **Contract chip.** When a contract is open, a chip above the input says "This
  contract". After the backend's `contract` event it says "Asking about
  D-00009736". Its × switches to asking about all contracts (`"contract": null`)
  until you open a different contract.
- **Chat.** Enter sends; Shift+Enter adds a new line. Each request sends the
  whole conversation so far. **Stop** aborts the request. **New chat** clears
  it. A quiet status line shows while the backend runs a tool ("Looking up the
  contract…"). Errors are shown in the conversation and don't clear it.
- **Nothing is stored.** The conversation lives in the open panel's memory only.
  Answers contain contract data, so nothing is saved to `chrome.storage` or
  anywhere else.
- **Answers are untrusted.** Markdown is rendered with
  [marked](https://marked.js.org) and sanitised with
  [DOMPurify](https://github.com/cure53/DOMPurify). Raw HTML in an answer is
  shown as text. Only basic formatting tags survive. Images become plain links,
  so an answer can't make the panel load anything. Links must be `http`,
  `https` or `mailto`, and open in a new tab with
  `rel="noopener noreferrer"`.
- **Permissions.** `sidePanel` and `tabs`, plus host access to
  `https://uatna11.springcm.com/*` (to read tab addresses) and
  `http://127.0.0.1:8770/*` (the backend). Nothing else.
- **Content security policy.** The manifest's `extension_pages` policy lets the
  panel load only its own scripts and styles and connect only to
  `http://127.0.0.1:8770`, so the browser itself blocks any other connection.

## Backend contract

`POST /chat` with JSON:

```json
{
  "messages": [{ "role": "user", "content": "When does this contract expire?" }],
  "contract": "a68e5ded-f503-f011-a140-9440c98d8e91"
}
```

`messages` holds the conversation so far, oldest first: only `user` and
`assistant` roles, as plain text. `contract` is the open contract's CLM document
id, or `null` to ask about all contracts.

The response is `text/event-stream`:

| Event | Data | Meaning |
|---|---|---|
| `contract` | `{"id", "document_number", "name"}` | Sent first when a contract was given |
| `text` | `{"delta"}` | The next piece of the answer (Markdown) |
| `tool` | `{"name", "status": "started" \| "done" \| "error"}` | A lookup is running |
| `done` | `{"credits"}` | The answer is complete |
| `error` | `{"message"}` | Something failed |

`GET /healthz` returns `{"ok": true}`.

## Develop

```sh
npm test             # unit tests (vitest), including the fake backend end to end
npm run typecheck
```

| Path | What it is |
|---|---|
| `public/manifest.json` | The MV3 manifest, copied into `dist/` |
| `sidepanel.html`, `src/sidepanel.ts`, `src/sidepanel.css` | The side panel UI |
| `src/background.ts` | Service worker: opens the panel from the toolbar icon, enables it on CLM tabs only |
| `src/contract.ts` | Address to contract id (pure) |
| `src/sse.ts` | Server-sent event parser and stream reader (pure) |
| `src/api.ts` | `/healthz` and `/chat` client |
| `src/conversation.ts` | Conversation history and contract selection (pure) |
| `src/markdown.ts` | Markdown rendering and sanitising |
| `tools/fake-backend.ts` | The fake backend |
| `tools/extension-id.ts` | Prints the extension id from the manifest key |

## Rules this extension keeps

- It never calls CLM, DocuSign, Nexos or any AI service, only the local backend.
- It has no secrets.
- It never starts CLM workflows, submits forms or sends envelopes. Don't test
  it by doing so: they notify real people, even in the sandbox.
