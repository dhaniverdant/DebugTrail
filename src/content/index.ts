import { PAGE_HOOK_SOURCE } from '../lib/constants';
import type { ExtensionMessage } from '../types/messages';
import {
  isDebugTrailPageMessage,
  type DebugTrailConsoleEventType,
} from '../types/debugtrail-messages';
import { isPageHookEvent, type PageHookEvent } from '../types/page-events';
import type { ConsoleLevel, LogEntryType } from '../types/session';

const hookUrl = chrome.runtime.getURL('page-hook.js');

/** Cached tab id for LOG_EVENT; background falls back to sender.tab.id. */
let captureTabId: number | null = null;

function setCaptureTabId(tabId: number | null): void {
  captureTabId = tabId;
}

const CONSOLE_EVENT_TO_LEVEL: Record<DebugTrailConsoleEventType, ConsoleLevel> = {
  LOG: 'log',
  WARN: 'warn',
  ERROR: 'error',
};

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

function forwardLogEvent(entry: {
  timestamp: number;
  type: LogEntryType;
  level?: ConsoleLevel;
  message: string;
  stack?: string;
  url: string;
  line?: number;
  column?: number;
}): void {
  chrome.runtime.sendMessage({
    type: 'LOG_EVENT',
    ...(captureTabId !== null ? { tabId: captureTabId } : {}),
    entry,
  } satisfies ExtensionMessage);
}

function forwardDebugTrailMessage(data: unknown): void {
  if (!isDebugTrailPageMessage(data)) return;

  if (data.type === 'DEBUGTRAIL_CONSOLE_EVENT') {
    forwardLogEvent({
      timestamp: data.timestamp ?? Date.now(),
      type: 'console',
      level: CONSOLE_EVENT_TO_LEVEL[data.eventType],
      message: data.message,
      url: data.url ?? window.location.href,
    });
    return;
  }

  if (data.type === 'DEBUGTRAIL_INTERNAL') {
    forwardLogEvent({
      timestamp: data.timestamp ?? Date.now(),
      type: 'internal',
      message: `${data.eventType}: ${data.message}`,
      url: data.url ?? window.location.href,
    });
  }
}

function forwardPageHookPayload(data: unknown): void {
  if (!isPageHookEvent(data)) return;

  const mapped = mapPageEvent(data);
  if (!mapped) return;

  forwardLogEvent({
    timestamp: Date.now(),
    type: mapped.type,
    level: mapped.level,
    message: data.message ?? '',
    stack: data.stack,
    url: data.url ?? window.location.href,
    line: data.line,
    column: data.column,
  });
}

function handlePageMessage(data: unknown): void {
  forwardDebugTrailMessage(data);
  forwardPageHookPayload(data);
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
        setCaptureTabId(session.tabId);
        injectPageHookViaTag();
      } else {
        setCaptureTabId(null);
      }
      resolve();
    });
  });
}

window.addEventListener(
  'message',
  (event) => {
    handlePageMessage(event.data);
  },
  true,
);

document.addEventListener(
  PAGE_HOOK_SOURCE,
  (event) => {
    handlePageMessage((event as CustomEvent).detail);
  },
  true,
);

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === 'INJECT_HOOK') {
    setCaptureTabId(message.tabId);
  }
  if (message.type === 'IS_CAPTURING' && !message.isCapturing) {
    setCaptureTabId(null);
  }
});

void syncCaptureStateFromSession();
