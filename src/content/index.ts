import type { ExtensionMessage } from '../types/messages';
import { isPageHookEvent, type PageHookEvent } from '../types/page-events';
import type { ConsoleLevel, LogEntryType } from '../types/session';

const hookUrl = chrome.runtime.getURL('page-hook.js');

/** Cached capture state — avoids async checks that drop logs during redirects. */
let captureTabId: number | null = null;
let isCapturing = false;

function setCaptureState(tabId: number | null, capturing: boolean): void {
  captureTabId = tabId;
  isCapturing = capturing;
}

function forwardToBackground(
  tabId: number,
  type: LogEntryType,
  payload: {
    message: string;
    level?: ConsoleLevel;
    stack?: string;
    url: string;
    line?: number;
    column?: number;
  },
): void {
  chrome.runtime.sendMessage({
    type: 'LOG_EVENT',
    tabId,
    entry: {
      timestamp: Date.now(),
      type,
      level: payload.level,
      message: payload.message,
      stack: payload.stack,
      url: payload.url,
      line: payload.line,
      column: payload.column,
    },
  } satisfies ExtensionMessage);
}

function mapPageEvent(data: PageHookEvent): {
  type: LogEntryType;
  level?: ConsoleLevel;
} | null {
  switch (data.kind) {
    case 'console':
      return { type: 'console', level: data.level ?? 'log' };
    case 'error':
      return { type: 'error' };
    case 'unhandledrejection':
      return { type: 'unhandledrejection' };
    case 'url_change':
      return { type: 'url_change' };
    case 'navigation_imminent':
      return { type: 'navigation_imminent' };
    default:
      return null;
  }
}

/** Fallback when background scripting injection is unavailable. */
function injectPageHookViaTag(): void {
  if (document.documentElement?.getAttribute('data-debugtrail-hook')) return;

  const script = document.createElement('script');
  script.src = hookUrl;
  script.async = false;
  script.onload = () => script.remove();
  script.onerror = () => {
    document.documentElement?.removeAttribute('data-debugtrail-hook');
  };
  const parent = document.documentElement || document.head || document.body;
  if (!parent) return;
  parent.appendChild(script);
  document.documentElement?.setAttribute('data-debugtrail-hook', '1');
}

async function syncCaptureStateFromSession(): Promise<void> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_SESSION' } satisfies ExtensionMessage, (response) => {
      const session = response?.session;
      if (session?.isCapturing && session.tabId) {
        setCaptureState(session.tabId, true);
        injectPageHookViaTag();
      } else {
        setCaptureState(null, false);
      }
      resolve();
    });
  });
}

window.addEventListener(
  'message',
  (event) => {
    if (event.source !== window || !isPageHookEvent(event.data)) return;
    if (!isCapturing || captureTabId === null) return;

    const data = event.data;
    const mapped = mapPageEvent(data);
    if (!mapped) return;

    forwardToBackground(captureTabId, mapped.type, {
      level: mapped.level,
      message: data.message ?? '',
      stack: data.stack,
      url: data.url ?? window.location.href,
      line: data.line,
      column: data.column,
    });
  },
  true,
);

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === 'INJECT_HOOK') {
    setCaptureState(message.tabId, true);
    // Primary injection is done by the background via chrome.scripting.executeScript.
    // Tag fallback only when the content script loads before that completes.
    injectPageHookViaTag();
  }
  if (message.type === 'IS_CAPTURING' && !message.isCapturing) {
    setCaptureState(null, false);
  }
});

void syncCaptureStateFromSession();
