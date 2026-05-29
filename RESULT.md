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
   window.__DEBUGTRAIL_CONSOLE_PATCHED__ = true;
   ```
   Second and later injections return immediately without re-patching console/history.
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
