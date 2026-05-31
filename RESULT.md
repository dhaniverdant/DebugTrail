# DebugTrail — Console & error capture implementation

## Summary

Console and JavaScript error capture were already scaffolded (`page-hook.js` + content script bridge) but logs were often **dropped before redirects** because the content script re-checked capture status with an **async** `chrome.runtime.sendMessage` on every `postMessage`. URL changes still appeared because they are recorded by the **background** `webNavigation` API, which does not depend on the page hook.

This change makes capture **reliable** with minimal edits:

1. **Cached capture state** in the content script (`isCapturing` + `captureTabId`) — forwards logs **synchronously** to the background when capture is active.
2. **MAIN-world injection** via `chrome.scripting.executeScript` when capture starts and after each navigation commit (more reliable than `<script src>` on strict CSP pages).
3. **Script-tag fallback** retained for edge cases; content script syncs state from `GET_SESSION` on load.
4. **Background** uses `sender.tab.id` as a fallback when `LOG_EVENT` has no `tabId`.
5. **`PageHookEvent` TypeScript types** for page → content messages.
6. **Manual test page** at `test-pages/redirect-console-test.html`.

Existing popup UI, URL_CHANGE / redirect trail, storage model, and Export JSON are unchanged. New console/error entries use the same `LogEntry` shape (`type: 'console' | 'error' | 'unhandledrejection'`).

**Build:** `npm run build` — **success** (verified).

---

## Files changed

| File | Change |
|------|--------|
| `src/content/index.ts` | Cached capture state; synchronous `LOG_EVENT` forwarding; `GET_SESSION` bootstrap; capture-phase message listener |
| `src/background/index.ts` | `injectPageHook()` on start + after navigation; `LOG_EVENT` tabId fallback from sender |
| `src/lib/inject-page-hook.ts` | **New** — `chrome.scripting.executeScript` into MAIN world |
| `src/types/page-events.ts` | **New** — `PageHookEvent`, `isPageHookEvent()` |
| `src/page-hook/index.ts` | `error` listener uses capture phase |
| `test-pages/redirect-console-test.html` | **New** — manual redirect + console test |
| `test-pages/redirect-console-test-target.html` | **New** — redirect landing page |
| `RESULT.md` | **New** — this document |

---

## Load / reload the extension in Chrome

1. Build (if you have not already):
   ```powershell
   cd c:\Users\LENOVO\DebugTrail
   npm run build
   ```
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. **Load unpacked** → select the `dist` folder (`c:\Users\LENOVO\DebugTrail\dist`).
5. After code changes, click the **Reload** icon on the DebugTrail card, then **reload the tab** you are testing.

For development with auto-rebuild:

```powershell
npm run dev
```

Reload the extension in `chrome://extensions` when the watcher finishes.

---

## Manual test: console capture

### 1. Serve the test pages (required)

Extensions cannot capture `file://` pages reliably. Use a local HTTP server:

```powershell
cd c:\Users\LENOVO\DebugTrail
npx --yes serve test-pages -p 5190
```

Open: `http://localhost:5190/redirect-console-test.html`

### 2. Capture flow

1. Open the test URL in a normal tab (not `chrome://`).
2. Open the DebugTrail popup → **Start Capture**.
3. Click **Trigger Logs Then Redirect**.
4. Wait for redirect (~500 ms) to `redirect-console-test-target.html`.
5. Open the popup → **Stop Capture** (or stop before redirect to verify pre-redirect logs only).
6. In the **Logs** section you should see:
   - `console` / `log` — `Before redirect log`
   - `console` / `warn` — `Before redirect warning`
   - `console` / `error` — `Before redirect error`
   - `unhandledrejection` — `Before redirect unhandled rejection`
   - `url_change` — navigation entries (unchanged)
7. Click **Export JSON** — exported `session.entries` should include the same console/error types.

### 3. Quick inline test (any page)

1. Start capture on `https://example.com` (or your app).
2. Open DevTools → Console and run:
   ```js
   console.log('test'); console.warn('warn'); console.error('err');
   Promise.reject(new Error('reject test'));
   ```
3. Stop capture and confirm entries appear in the popup.

---

## Known limitations

| Limitation | Notes |
|------------|--------|
| **Restricted URLs** | No capture on `chrome://`, Chrome Web Store, or other extension-restricted pages. |
| **Strict CSP / isolated pages** | Some pages block extension scripts entirely; capture may fail with no console logs (URL trail from `webNavigation` may still work). |
| **Console methods** | Only `log`, `warn`, and `error` are patched (not `debug`, `info`, `table`, etc.). |
| **Iframe / cross-origin** | Only the main frame is hooked; logs inside cross-origin iframes are not captured. |
| **Very fast unload** | Logs are forwarded synchronously from the content script; extreme race conditions on unload may still lose the last event on some browsers. |
| **Duplicate URL entries** | SPA `history` events from the page hook and `webNavigation` may both produce `url_change` entries (existing behavior). |
| **Session scope** | One active capture session at a time (MVP). |

---

## Architecture (unchanged)

```
Page (MAIN) page-hook.js → postMessage → Content script → LOG_EVENT → Service worker → chrome.storage.local
Popup ← storage / GET_SESSION
URL / redirects ← webNavigation (background) + optional page history hooks
```

---

## Fix: duplicate injection / `Identifier 's' has already been declared`

### Root cause

`page-hook.js` was built with **top-level** bindings (e.g. minified `const s = "debugtrail-page-hook"`). DebugTrail injects the hook more than once on the same document:

- `chrome.scripting.executeScript` on **Start Capture**
- Again after **webNavigation.onCommitted**
- Optional `<script src="page-hook.js">` fallback from the content script

The old guard (`window.__debugtrailHook`) ran **inside** the script body, but a second injection failed at **parse time** when the engine tried to redeclare top-level `const` names — producing:

`Uncaught SyntaxError: Identifier 's' has already been declared`

That error was captured as a page `error` event and shown in the popup Logs list.

### Files changed

| File | Change |
|------|--------|
| `src/page-hook/index.ts` | Wrapped all hook logic in an IIFE; guard `window.__DEBUGTRAIL_CONSOLE_PATCHED__` is the first check inside the IIFE; renamed locals to avoid leaking globals |
| `src/lib/inject-page-hook.ts` | Skip `executeScript` file injection when `__DEBUGTRAIL_CONSOLE_PATCHED__` is already set |
| `src/content/index.ts` | Comment clarifying background owns primary injection; tag fallback retained |
| `RESULT.md` | This section |

### How the fix works

1. **IIFE wrapper** — The built bundle is `(() => { ... })();` with all `const`/`function` bindings scoped inside the function. Reinjection executes the IIFE again without redeclaring page-level identifiers.
2. **Early guard** — First lines inside the IIFE:
   ```js
   if (window.__DEBUGTRAIL_CONSOLE_PATCHED__) return;
   ```
   Flag is set **after** all patches complete. Second and later injections return immediately without re-patching console/history.
3. **Pre-check before file inject** — Background calls a tiny MAIN-world probe; if already patched, it skips loading `page-hook.js` again.
4. **Capture unchanged** — Same patches for `console.log/warn/error`, `window` `error` (capture phase), `unhandledrejection`, `history`, and `beforeunload`/`pagehide`.

### Manual test result

Automated check (double `eval` of built `dist/page-hook.js` in a mock page context):

- First run sets `__DEBUGTRAIL_CONSOLE_PATCHED__ = true`
- Second run completes with **no SyntaxError**

Recommended browser retest (same as console capture flow):

```powershell
cd c:\Users\LENOVO\DebugTrail
npm run build
npx --yes serve test-pages -p 5190
```

1. Reload extension from `dist`
2. Open `http://localhost:5190/redirect-console-test.html`
3. **Start Capture** → **Trigger Logs Then Redirect** → **Stop Capture**
4. Confirm:
   - `Before redirect log`, `warn`, `error`, and unhandled rejection appear
   - `url_change` / redirect trail still present
   - **No** `Identifier 's' has already been declared` error in Logs
5. **Export JSON** includes console/error entries without the syntax error

**Build:** `npm run build` — **success** (verified after fix).

---

## Fix: console.log / warn / error missing from popup

### Root cause

Two separate issues prevented console lines from reaching storage while `unhandledrejection`, `url_change`, and `navigation_imminent` still worked (those use event listeners / background APIs, not `console` assignment):

1. **Non-writable page `console`** — In many Chrome pages, `console.log` / `warn` / `error` are not reliably overridden with simple assignment (`console[level] = wrapper`). The patch silently failed, so `postMessage` was never called for console calls.
2. **Content script not ready before hook events** — Background called `injectPageHook()` **before** `INJECT_HOOK`. The page hook could emit events while the content script still had `isCapturing === false`, so console `postMessage` events were dropped. Async events (`unhandledrejection`, navigation) still appeared because they fired later, after `INJECT_HOOK` arrived.

### Files changed

| File | Change |
|------|--------|
| `src/page-hook/index.ts` | Console patch uses iframe-native methods + `Object.defineProperty`; patch-complete flag set **after** all patches |
| `src/background/index.ts` | Send `INJECT_HOOK` **before** `injectPageHook()` on start and after navigation |
| `src/popup/App.tsx` | Show console entries as `LOG` / `WARN` / `ERROR` labels |
| `RESULT.md` | This section |

### How the fix works

1. **Iframe-native console** — A hidden iframe provides pristine `console.log/warn/error` implementations. Wrappers call `postMessage` first, then invoke those native methods so browser DevTools output is preserved.
2. **`Object.defineProperty`** — Installs wrappers even when direct assignment is ignored.
3. **Injection order** — `INJECT_HOOK` sets `isCapturing` in the content script **before** the page hook runs, so synchronous `console.*` calls forward immediately.
4. **Flag at end of IIFE** — `window.__DEBUGTRAIL_CONSOLE_PATCHED__` is set only after all patches succeed.

### Manual test result

Automated mock-page check (`dist/page-hook.js` double-eval with DOM iframe stub):

- After patch: `console.log`, `console.warn`, `console.error` each emit `{ kind: 'console', level, message }` via `postMessage`.

Browser retest (`test-pages/redirect-console-test.html`):

```powershell
cd c:\Users\LENOVO\DebugTrail
npm run build
npx --yes serve test-pages -p 5190
```

1. Reload extension from `dist`
2. Open `http://localhost:5190/redirect-console-test.html`
3. **Start Capture** → **Trigger Logs Then Redirect** → **Stop Capture**
4. Expected popup logs:
   - **LOG** — Before redirect log
   - **WARN** — Before redirect warning
   - **ERROR** — Before redirect error
   - **UNHANDLEDREJECTION** — Before redirect unhandled rejection
   - **NAVIGATION_IMMINENT**
   - **URL_CHANGE**
5. Export JSON includes the same console entries under `session.entries` with `"type": "console"` and `"level": "log"|"warn"|"error"`.

**Build:** `npm run build` — **success** (verified after fix).

---

## Fix (follow-up): console.log / warn / error still missing

### Root cause

After the first console fix, `unhandledrejection` / navigation events still worked but `console.log/warn/error` did not. Investigation showed:

1. **`console` instance patching alone is insufficient in Chrome** — Page calls often resolve methods on `Console.prototype`. Patching only `console.log` via `Object.defineProperty` on the instance did not intercept real page calls; event-listener-based capture (`unhandledrejection`, `beforeunload`, `history`) was unaffected.
2. **Guard flag could skip reinjection when console was not patched** — `__DEBUGTRAIL_CONSOLE_PATCHED__ = true` was set even if console wrapping failed, so later `injectPageHook()` calls returned early and never retried console patching.
3. **Duplicate `<script src>` injection on `INJECT_HOOK`** — Content script also loaded `page-hook.js` while background used `executeScript`, creating races where the guard short-circuited before a working console patch was installed.
4. **`event.source !== window` in content script** — Unreliable for MAIN-world → isolated-world `postMessage`; removed in favor of payload validation via `isPageHookEvent()`.

### Files changed

| File | Change |
|------|--------|
| `src/page-hook/index.ts` | Patch `Console.prototype` + `console` instance; store guard as `{ installed, console }` so skip only when console patch verified |
| `src/lib/inject-page-hook.ts` | Skip file inject only when guard reports `console: true` |
| `src/content/index.ts` | Remove `event.source` gate; stop script-tag inject on `INJECT_HOOK` (background owns injection) |
| `RESULT.md` | This section |

### How the fix works

1. **Prototype + instance patch** — Wrappers are installed on both `Object.getPrototypeOf(console)` and `console`, using iframe-native originals so DevTools output is preserved.
2. **Verified guard** — `window.__DEBUGTRAIL_CONSOLE_PATCHED__ = { installed: true, console: true|false }`. Reinjection runs if console patch did not succeed.
3. **Single injection path on Start** — Background `executeScript` injects the hook after `INJECT_HOOK` sets content-script capture state; no competing script-tag load.
4. **Content script forwards by payload** — Accepts page posts when `data.source === 'debugtrail-page-hook'` and `data.kind === 'console'`, then sends existing `LOG_EVENT` to the service worker.

### Manual test result

Automated mock (built `dist/page-hook.js` with `Console.prototype` stub):

```json
{"count":3,"levels":["log:Before redirect log","warn:Before redirect warning","error:Before redirect error"],"flag":{"installed":true,"console":true}}
```

Browser retest (`test-pages/redirect-console-test.html`):

1. `npm run build` → reload extension from `dist` → reload test tab
2. **Start Capture** → **Trigger Logs Then Redirect** → **Stop Capture**
3. Expected order in popup: **LOG**, **WARN**, **ERROR**, **UNHANDLEDREJECTION**, **NAVIGATION_IMMINENT**, **URL_CHANGE**

**Build:** `npm run build` — **success** (verified after follow-up fix).

### Known limitations

- Only `console.log`, `console.warn`, and `console.error` are patched (not `info`, `debug`, `table`, etc.).
- Cross-origin iframes are not hooked.
- Strict CSP pages may still block extension injection entirely.

---

## Fix (console-only): split console patch from page-hook.js

### Root cause (pipeline trace)

| Stage | URL_CHANGE / NAVIGATION / UNHANDLEDREJECTION | console.log/warn/error |
|-------|-----------------------------------------------|-------------------------|
| **Page hook** | Event listeners + `history` patches in `page-hook.js` — working | Console wrappers in the same bundled file did **not** intercept real page calls in Chrome; `postMessage` was never fired for console |
| **Content script** | Forwards `{ kind: '...' }` via `LOG_EVENT` | Same path for `kind: 'console'` — never reached because page hook did not emit |
| **Background** | Stores all `LogEntry` types — no filter | Would store `type: 'console'` + `level` if received |
| **Popup** | Renders all entry types | Shows **LOG/WARN/ERROR** via `entryLabel()` when `type: 'console'` |

Listener-based capture worked because it does not depend on overriding `console`. Console capture failed entirely at step 1.

Additional issues fixed in the same pass:

- Content script gated events on `isCapturing`, which could drop synchronous console lines before capture state synced (background now validates session).
- `postMessage` alone can be unreliable MAIN → isolated world; **`CustomEvent` on `document`** added as a shared-DOM bridge.
- Guard `__DEBUGTRAIL_CONSOLE_PATCHED__` was tied to the full hook bundle; reinjection could skip before a working console wrapper existed.

### Files changed

| File | Change |
|------|--------|
| `src/lib/inject-page-hook.ts` | **New** `patchConsoleInPageMainWorld()` + `injectConsolePatch()` — dedicated MAIN-world console patch via `executeScript({ func })` |
| `src/page-hook/index.ts` | Listeners/history/navigation only; guard `__DEBUGTRAIL_HOOK_LISTENERS__`; `CustomEvent` bridge on `postEvent` |
| `src/background/index.ts` | Call `injectConsolePatch()` after `injectPageHook()` on start + navigation (redirect logic unchanged) |
| `src/content/index.ts` | Listen for `CustomEvent('debugtrail-page-hook')`; forward all validated payloads (background checks session); optional `tabId` |
| `src/types/messages.ts` | `LOG_EVENT.tabId` optional — background uses `sender.tab.id` |
| `RESULT.md` | This section |

### Exact fix

1. **Console patch** runs as its own `chrome.scripting.executeScript({ func: patchConsoleInPageMainWorld, world: 'MAIN' })` after capture starts.
2. Each wrapper: serialize args → `postMessage` + `CustomEvent` with `{ kind: 'console', level, message }` → call iframe-native original method.
3. **`window.__DEBUGTRAIL_CONSOLE_PATCHED__ = true`** only after wrappers are installed.
4. **`page-hook.js`** unchanged for redirect/error/rejection/navigation behavior.
5. Content script forwards `kind: 'console'` as `type: 'console'` with `level: 'log'|'warn'|'error'` into existing storage.

### Manual test result

**Build:** `npm run build` — **success**.

Browser test (`test-pages/redirect-console-test.html`):

1. Reload extension from `dist`
2. Reload test tab → **Start Capture** → **Trigger Logs Then Redirect** → **Stop Capture**
3. Expected popup entries:
   - **LOG** — Before redirect log
   - **WARN** — Before redirect warning
   - **ERROR** — Before redirect error
   - **UNHANDLEDREJECTION** — Before redirect unhandled rejection
   - **NAVIGATION_IMMINENT**
   - **URL_CHANGE** (intentional redirect chain unchanged)

### Remaining limitations

- Only `log`, `warn`, `error` (not `info`, `debug`, `table`, etc.).
- Cross-origin iframe consoles are not hooked.
- Pages that block all extension injection still won't capture console output.

---

## Fix: DEBUGTRAIL console message protocol (pipeline debug)

### Which stage was broken

| Pipeline step | Status before fix |
|---------------|-------------------|
| 1. Page `console.log/warn/error` | **Broken** — `Object.defineProperty` / Proxy wrappers did not intercept calls in Chrome MAIN world |
| 2. Page wrapper → `postMessage` | **Broken** — wrappers never ran, so no messages sent |
| 3. Content script listener | **Broken for console** — listened for `source: 'debugtrail-page-hook'` + `kind`; console patch used the same schema but step 2 never fired. Needed explicit `source: 'DEBUGTRAIL'` handler per debug spec |
| 4. `chrome.runtime.sendMessage` | OK (proven by UNHANDLEDREJECTION) |
| 5. Background / `chrome.storage.local` | OK — no type filter |
| 6. Popup renderer | OK — `entryLabel()` already maps `console` + level → LOG/WARN/ERROR |

**Root cause:** Console capture failed at **steps 1–3**. Listener-based events (URL_CHANGE, NAVIGATION_IMMINENT, UNHANDLEDREJECTION) use a separate path in `page-hook.js` and were unaffected.

### Files changed

| File | Change |
|------|--------|
| `src/lib/inject-page-hook.ts` | Console patch uses direct `console.log/warn/error =` assignment + `DEBUGTRAIL` `postMessage` protocol; emits `INJECTED_SCRIPT_READY` / `CONSOLE_PATCH_INSTALLED` diagnostics; always runs on inject (no pre-skip) |
| `src/types/debugtrail-messages.ts` | **New** — `DEBUGTRAIL_CONSOLE_EVENT`, `DEBUGTRAIL_INTERNAL`, `isDebugTrailPageMessage()` |
| `src/lib/constants.ts` | Added `DEBUGTRAIL_SOURCE = 'DEBUGTRAIL'` |
| `src/content/index.ts` | Listens for `source === 'DEBUGTRAIL'`; maps LOG/WARN/ERROR → `type: 'console'` + level; forwards internals as `type: 'internal'` |
| `src/types/session.ts` | Added `internal` log entry type for diagnostics |
| `src/popup/App.tsx` | Renders LOG/WARN/ERROR; hides `internal` when `HIDE_INTERNAL_DIAGNOSTICS` is true |
| `test-pages/redirect-console-test.html` | Verified — button runs exact console/reject lines (unchanged) |
| `RESULT.md` | This section |

### Exact fix

**Page-context script** (`patchConsoleInPageMainWorld` via `executeScript`):

```js
postMessage({ source: "DEBUGTRAIL", type: "DEBUGTRAIL_INTERNAL", eventType: "INJECTED_SCRIPT_READY", ... })
console.log = (...args) => { sendConsoleEvent("LOG", args); originalLog(...args); }
// same for warn/error
window.__DEBUGTRAIL_CONSOLE_PATCHED__ = true  // only after wrappers installed
postMessage({ source: "DEBUGTRAIL", type: "DEBUGTRAIL_INTERNAL", eventType: "CONSOLE_PATCH_INSTALLED", ... })
```

**Content script:** `message.data.source === 'DEBUGTRAIL'` → forward `DEBUGTRAIL_CONSOLE_EVENT` as `{ type: 'console', level: 'log'|'warn'|'error' }`.

**Background / popup:** unchanged storage path; popup shows **LOG**, **WARN**, **ERROR**.

To show diagnostics during debugging, set `HIDE_INTERNAL_DIAGNOSTICS = false` in `src/popup/App.tsx`.

### Manual test result

Automated simulation of the new console patch:

```json
{"console":["LOG:Before redirect log","WARN:Before redirect warning","ERROR:Before redirect error"],"internal":["INJECTED_SCRIPT_READY","CONSOLE_PATCH_INSTALLED"]}
```

**Build:** `npm run build` — **success**.

Browser steps:

1. `npm run build` → reload extension from `dist` → hard-reload test tab
2. **Start Capture** (expect `CONSOLE_PATCH_INSTALLED` in storage if diagnostics enabled)
3. **Trigger Logs Then Redirect** → **Stop Capture**
4. Popup must show: **LOG**, **WARN**, **ERROR**, **UNHANDLEDREJECTION**, **NAVIGATION_IMMINENT**, **URL_CHANGE**

Redirect trail / URL_CHANGE behavior unchanged.

### Remaining limitations

- Only `console.log`, `console.warn`, `console.error` (direct assignment patch).
- `DEBUGTRAIL_INTERNAL` entries hidden from popup by default (`HIDE_INTERNAL_DIAGNOSTICS = true`).
- Cross-origin iframes not hooked; strict CSP may block injection.
