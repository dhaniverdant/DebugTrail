# DebugTrail — Project Blueprint

Developer tool Chrome Extension (Manifest V3) that captures console output, JavaScript errors, URL changes, and redirect trails **before** navigation completes.

**Stack:** Vite · React · TypeScript · Tailwind CSS · Chrome Extension MV3

**Scope:** MVP only — no dashboards, cloud sync, or multi-tab orchestration unless noted as future work.

---

## 1. Extension architecture (high level)

DebugTrail uses the standard MV3 split: **one popup**, **one service worker**, **one content script** injected on demand (when capture is active).

```
┌─────────────────────────────────────────────────────────────────┐
│                         Browser tab (page)                       │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  Page JS + DOM                                             │  │
│  │       ▲                                                    │  │
│  │       │ postMessage / custom events (isolated world)       │  │
│  │  ┌────┴────────────────────────────────────────────────┐  │  │
│  │  │  Content script (MAIN world hook via injected script) │  │  │
│  │  │  - Wrap console.*                                   │  │  │
│  │  │  - window.onerror / unhandledrejection                │  │  │
│  │  │  - beforeunload / navigation hints                    │  │  │
│  │  └────┬────────────────────────────────────────────────┘  │  │
│  └───────┼───────────────────────────────────────────────────┘  │
└──────────┼──────────────────────────────────────────────────────┘
           │ chrome.runtime.sendMessage
           ▼
┌─────────────────────────────────────────────────────────────────┐
│  Service worker (background)                                     │
│  - Capture session state (on/off, tabId)                         │
│  - Append events to chrome.storage.local                         │
│  - Optional: chrome.webNavigation for URL / redirect trail       │
└──────────┬──────────────────────────────────────────────────────┘
           │ chrome.storage.onChanged (optional) / messages
           ▼
┌─────────────────────────────────────────────────────────────────┐
│  Popup (React UI)                                                │
│  - Start / Stop capture                                          │
│  - List logs for active session                                    │
│  - Export JSON                                                   │
└─────────────────────────────────────────────────────────────────┘
```

### Why this split?

| Piece | Runs where | Why |
|-------|------------|-----|
| **Popup** | Extension UI only | User controls; reads storage; no access to page DOM |
| **Service worker** | Extension background | Single place for session state, persistence, `webNavigation` |
| **Content script** | Inside the tab | Must observe page `console` and errors; cannot run in popup or SW |

**Important MV3 constraint:** Content scripts run in an **isolated world** — they do not see the page’s real `console` object. For MVP, inject a small **page script** (via `<script src="...">` or inline bundle) that patches `console` and posts structured events to the content script, which forwards them to the service worker. Keep this injection minimal and only while capture is on.

### Capture lifecycle (MVP)

1. User opens popup → clicks **Start Capture** on the active tab.
2. Popup asks service worker to start session for `tabId` + initial URL.
3. Service worker sets `capturing: true`, registers listeners, tells content script to inject hooks (or uses `chrome.scripting.executeScript` if not auto-injected).
4. Events flow: page → content script → service worker → `chrome.storage.local`.
5. **Stop Capture** flips flag, removes/inactivates hooks, keeps data in storage for view/export.
6. Popup reads storage and renders the log list; **Export** downloads one JSON blob.

---

## 2. `manifest.json` structure (planned)

```json
{
  "manifest_version": 3,
  "name": "DebugTrail",
  "version": "0.1.0",
  "description": "Capture console logs, errors, and redirect trails before navigation.",
  "permissions": [
    "storage",
    "activeTab",
    "scripting",
    "webNavigation"
  ],
  "host_permissions": [
    "<all_urls>"
  ],
  "action": {
    "default_popup": "popup.html",
    "default_title": "DebugTrail"
  },
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "content_scripts": [
    {
      "matches": ["<all_urls>"],
      "js": ["content.js"],
      "run_at": "document_start"
    }
  ],
  "web_accessible_resources": [
    {
      "resources": ["page-hook.js"],
      "matches": ["<all_urls>"]
    }
  ]
}
```

### Field-by-field rationale

| Field | Purpose |
|-------|---------|
| `manifest_version: 3` | Required for new extensions; service worker replaces background page |
| `permissions.storage` | Persist sessions and log entries in `chrome.storage.local` |
| `permissions.activeTab` | Operate on the tab user invoked the extension from without broad tab permission at install |
| `permissions.scripting` | Inject page hook on Start when content script was not loaded at `document_start` |
| `permissions.webNavigation` | Reliable URL change + redirect chain via `onBeforeNavigate` / `onCommitted` |
| `host_permissions` | Content script + navigation on arbitrary sites (MVP: all URLs; tighten later if needed) |
| `action.default_popup` | React-built popup entry |
| `background.service_worker` | Session orchestration and storage writes |
| `content_scripts` | Bridge between page and extension; early `document_start` to catch early logs |
| `web_accessible_resources` | Page-world hook script loaded into the DOM |

**MVP simplification:** Use `activeTab` + user gesture (popup click) for injection where possible. `host_permissions` is still needed for content scripts on all matched pages once capture starts — document this for store review.

**Not in MVP manifest:** `devtools`, `sidePanel`, `offscreen`, `nativeMessaging`, `alarms` (unless SW sleep becomes an issue — defer).

---

## 3. Background service worker responsibilities

The service worker is the **source of truth** for whether capture is active and for **writing** to storage.

### Core duties

1. **Session management**
   - `startCapture(tabId, url)` — create or reset session, set `isCapturing: true`
   - `stopCapture(tabId)` — set `isCapturing: false`, record `endedAt`

2. **Event ingestion**
   - Receive messages: `CONSOLE`, `ERROR`, `URL_CHANGE`, `NAVIGATION` (from content script or `webNavigation`)
   - Normalize to `LogEntry`, append to current session in storage

3. **URL & redirect trail**
   - Listen to `chrome.webNavigation.onBeforeNavigate` and `onCommitted` filtered by `tabId`
   - Build ordered trail: `{ from, to, transitionType, timestamp }`
   - Complement page-side `beforeunload` / `pagehide` signals for “about to leave” context

4. **Storage I/O**
   - Read/write `chrome.storage.local` key e.g. `debugtrail:currentSession` and optional `debugtrail:sessions` ring buffer (MVP: **one active session only**)

5. **Message routing**
   - Handle popup requests: `GET_SESSION`, `START`, `STOP`, `CLEAR`, `EXPORT_PAYLOAD`

### What the service worker does **not** do (MVP)

- No UI rendering
- No direct DOM or `console` access
- No long-running network calls or sync

### SW lifetime note

MV3 service workers suspend when idle. **All state must live in `chrome.storage.local`**, not only in memory. On wake, reload session from storage before handling messages.

---

## 4. Content script responsibilities

Runs at `document_start` in the tab’s **isolated world**.

### Core duties

1. **Gate on capture flag**
   - On load, ask service worker: “is this tab capturing?” If no, exit early (minimal overhead).

2. **Inject page-world hook** (when capturing)
   - Insert `page-hook.js` once per document
   - Listen for `window.postMessage` from the page script with a agreed `source: 'debugtrail'` field

3. **Forward events**
   - `chrome.runtime.sendMessage({ type, payload, tabId, url, timestamp })`

4. **URL hints from the page**
   - `history.pushState` / `replaceState` / `popstate` (monkey-patch in page hook, forward to content script)
   - `beforeunload` / `pagehide` — emit “navigation imminent” with last known URL (pairs with SW `webNavigation`)

5. **Cleanup on stop**
   - Stop listening; optionally leave hook inert (do not restore original `console` in MVP — page reload clears state)

### What the content script does **not** do (MVP)

- No storage writes (avoid races; SW is single writer)
- No popup logic

---

## 5. Popup UI responsibilities (React + Tailwind)

Single small window (~400×500px target).

### Screens / states (MVP = one screen)

| UI element | Behavior |
|------------|----------|
| **Start Capture** | `chrome.tabs.query({ active: true, currentWindow: true })` → message SW `START` with tab id + URL |
| **Stop Capture** | Message SW `STOP` |
| **Status badge** | Idle / Capturing (from storage or SW reply) |
| **Current tab URL** | Display URL at session start + latest from session |
| **Log list** | Virtualized or simple scroll list: time, type icon, message preview |
| **Export JSON** | Build blob from `GET_SESSION` / read storage → `download` via `<a download>` or `chrome.downloads` (optional permission; MVP can use object URL in popup) |
| **Clear** (optional) | Reset current session in storage |

### Data flow

- On mount: fetch current session from SW or `chrome.storage.local`
- Optional: `chrome.storage.onChanged` listener to refresh list while popup open
- No direct content script communication from popup (always via SW)

### Styling

- Tailwind utility classes only; dark-friendly default for dev tools aesthetic
- No routing library — single component tree

---

## 6. Data model for captured logs

### Session (top-level document in storage)

```ts
interface CaptureSession {
  id: string;                    // uuid
  tabId: number;
  startedAt: number;             // epoch ms
  endedAt?: number;
  isCapturing: boolean;
  initialUrl: string;
  latestUrl: string;
  redirectTrail: RedirectStep[];
  entries: LogEntry[];
}

interface RedirectStep {
  timestamp: number;
  fromUrl: string;
  toUrl: string;
  transitionType?: string;     // from webNavigation TransitionType
  source: 'webNavigation' | 'history' | 'beforeunload';
}

interface LogEntry {
  id: string;                    // uuid
  timestamp: number;
  type: LogEntryType;
  level?: 'log' | 'warn' | 'error';
  message: string;               // serialized console args (JSON-safe)
  stack?: string;                // for errors
  url: string;                   // page URL when event fired
  line?: number;
  column?: number;
}

type LogEntryType =
  | 'console'
  | 'error'              // window.onerror
  | 'unhandledrejection'
  | 'url_change'
  | 'navigation_imminent';
```

### Storage keys (MVP)

| Key | Value |
|-----|-------|
| `debugtrail:session` | Single `CaptureSession` — only one active/recent session for MVP |

**Future (out of scope):** `debugtrail:sessions[]` history, per-domain filters, size caps with rotation.

### Serialization rules

- `console` args: `String(arg)` with try/catch; objects via `JSON.stringify` when safe, else `"[object]"` 
- Cap message length (e.g. 8 KB per entry) to avoid blowing `storage.local` quota (~10 MB)
- Cap entries (e.g. last 500) with FIFO trim in SW on append

### Export format

Exported file = pretty-printed `CaptureSession` JSON:

```json
{
  "exportedAt": "ISO-8601",
  "extension": "DebugTrail",
  "version": "0.1.0",
  "session": { ...CaptureSession }
}
```

---

## 7. Vite project layout (planned, no implementation yet)

```
DebugTrail/
├── PROJECT_BLUEPRINT.md      ← this file
├── package.json
├── vite.config.ts            # multi-entry: popup, background, content, page-hook
├── manifest.json             # copied to dist; paths point to built bundles
├── src/
│   ├── popup/                # React entry
│   ├── background/           # service worker entry
│   ├── content/              # content script entry
│   ├── page-hook/            # page-world script (no chrome.* APIs)
│   ├── types/                # shared CaptureSession, LogEntry
│   └── lib/                  # serializeArgs, uuid, messaging helpers
├── public/
│   └── icons/
└── dist/                     # load unpacked in chrome://extensions
```

Build outputs separate IIFE/ES chunks per entry; `@crxjs/vite-plugin` or manual manifest path mapping — decide at scaffold time (prefer **@crxjs/vite-plugin** for less config drift).

---

## 8. Messaging contract (MVP)

| Message `type` | Direction | Payload |
|----------------|-----------|---------|
| `START_CAPTURE` | popup → SW | `{ tabId }` |
| `STOP_CAPTURE` | popup → SW | `{ tabId }` |
| `GET_SESSION` | popup → SW | `{}` → returns `CaptureSession` |
| `LOG_EVENT` | content → SW | `{ entry: Partial<LogEntry> }` |
| `CAPTURE_STATUS` | content → SW | `{ tabId, isCapturing }` query |
| `IS_CAPTURING` | SW → content | `{ tabId, isCapturing }` |

Use `chrome.runtime.sendMessage` with Promise wrappers in TS. No `externally_connectable` in MVP.

---

## 9. MVP feature checklist → components

| # | Feature | Owner |
|---|---------|--------|
| 1 | Start / Stop buttons | Popup → SW |
| 2 | Capture current tab URL | SW on `START` via `tabs.get(tabId)` |
| 3 | URL changes + redirect trail | SW `webNavigation` + page hook `history` |
| 4 | console.log/warn/error | page-hook → content → SW |
| 5 | `chrome.storage.local` | SW read/write |
| 6 | Show logs in popup | Popup reads storage / `GET_SESSION` |
| 7 | Export JSON | Popup formats session + download |

---

## 10. Explicit non-goals (avoid overengineering)

- Multiple simultaneous tab captures
- DevTools panel integration
- Source maps / pretty stack traces
- Log filtering UI, search, or tags
- Cloud backup or team sharing
- Replay or HAR export
- Automatic capture on every page load
- `chrome.debugger` API
- Offscreen documents for recording
- IndexedDB (storage.local is enough for MVP)
- Full `console` method parity (`debug`, `table`, `trace`, etc.) — only log/warn/error

---

## 11. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Isolated world cannot patch page `console` | Page-world `page-hook.js` + postMessage |
| SW sleeps and loses memory state | Persist every append to `storage.local` |
| Storage quota exceeded | Entry count + message size caps |
| CSP blocks inline script injection | Use `web_accessible_resources` + external script `src` |
| Missed logs before content script loads | `document_start` + inject hook immediately when capture starts on SPAs |
| Extension on `chrome://` URLs | Disable UI with message “cannot capture this page” |

---

## 12. Implementation order (when coding starts)

1. Vite + React + TS + Tailwind scaffold with multi-entry build
2. `manifest.json` + empty SW / content / popup wiring (ping-pong message)
3. Storage model + SW session start/stop
4. Page hook + console + error capture
5. `webNavigation` redirect trail
6. Popup log list + export
7. Manual test on a redirect test page and a SPA

---

## 13. Manual test scenarios (acceptance)

1. Static page: `console.log/warn/error` appear in popup after stop
2. `throw new Error()` and unhandled `Promise.reject` captured with stack
3. `location.href = ...` or meta refresh shows redirect trail entries
4. SPA `history.pushState` updates `latestUrl` and trail
5. Export JSON validates and includes all entry types
6. Stop → reload extension popup → data still present until Clear

---

*Next step after approval of this blueprint: scaffold the Vite project and implement in the order above.*
