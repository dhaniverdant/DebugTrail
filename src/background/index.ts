import { injectConsolePatch, injectPageHook } from '../lib/inject-page-hook';
import { clampMessage } from '../lib/serialize';
import { getSession, setSession, trimEntries } from '../lib/storage';
import { uuid } from '../lib/uuid';
import type { ExtensionMessage, MessageResponse } from '../types/messages';
import type { CaptureSession, LogEntry, RedirectStep } from '../types/session';

async function startCapture(tabId: number): Promise<MessageResponse> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return { ok: false, error: 'Tab not found' };
  }

  const url = tab.url ?? '';
  if (!url || url.startsWith('chrome://') || url.startsWith('chrome-extension://')) {
    return { ok: false, error: 'Cannot capture this page (restricted URL)' };
  }

  const session: CaptureSession = {
    id: uuid(),
    tabId,
    startedAt: Date.now(),
    isCapturing: true,
    initialUrl: url,
    latestUrl: url,
    redirectTrail: [],
    entries: [],
  };

  await setSession(session);

  try {
    await chrome.tabs.sendMessage(tabId, { type: 'INJECT_HOOK', tabId });
  } catch {
    // Content script may not be ready yet; re-inject on navigation via onCommitted
  }

  await injectPageHook(tabId);
  await injectConsolePatch(tabId);

  return { ok: true, session };
}

async function stopCapture(tabId: number): Promise<MessageResponse> {
  const session = await getSession();
  if (!session || session.tabId !== tabId) {
    return { ok: true, session: session ?? null };
  }

  session.isCapturing = false;
  session.endedAt = Date.now();
  await setSession(session);

  try {
    await chrome.tabs.sendMessage(tabId, {
      type: 'IS_CAPTURING',
      tabId,
      isCapturing: false,
    });
  } catch {
    // tab may be closed
  }

  return { ok: true, session };
}

async function appendLogEntry(
  tabId: number,
  partial: Omit<LogEntry, 'id'> & { id?: string },
): Promise<void> {
  const session = await getSession();
  if (!session || !session.isCapturing || session.tabId !== tabId) return;

  const entry: LogEntry = {
    id: partial.id ?? uuid(),
    timestamp: partial.timestamp,
    type: partial.type,
    level: partial.level,
    message: clampMessage(partial.message),
    stack: partial.stack,
    url: partial.url,
    line: partial.line,
    column: partial.column,
  };

  session.entries.push(entry);
  if (partial.url) session.latestUrl = partial.url;

  await setSession(trimEntries(session));
}

async function appendRedirectStep(tabId: number, step: RedirectStep): Promise<void> {
  const session = await getSession();
  if (!session || !session.isCapturing || session.tabId !== tabId) return;

  const last = session.redirectTrail[session.redirectTrail.length - 1];
  if (
    last &&
    last.toUrl === step.toUrl &&
    last.fromUrl === step.fromUrl &&
    step.timestamp - last.timestamp < 50
  ) {
    return;
  }

  session.redirectTrail.push(step);
  session.latestUrl = step.toUrl;
  await setSession(session);
}

function setupWebNavigation(): void {
  const handleNavigate = (
    details: { tabId: number; frameId: number; url: string; transitionType?: string },
    source: RedirectStep['source'],
  ) => {
    void (async () => {
      const session = await getSession();
      if (!session?.isCapturing || session.tabId !== details.tabId) return;
      if (details.frameId !== 0) return;

      const fromUrl = session.latestUrl;
      const toUrl = details.url;
      if (!toUrl || fromUrl === toUrl) return;

      await appendRedirectStep(details.tabId, {
        timestamp: Date.now(),
        fromUrl,
        toUrl,
        transitionType: details.transitionType,
        source,
      });

      await appendLogEntry(details.tabId, {
        timestamp: Date.now(),
        type: 'url_change',
        message: `${fromUrl} → ${toUrl}`,
        url: toUrl,
      });

      try {
        await chrome.tabs.sendMessage(details.tabId, { type: 'INJECT_HOOK', tabId: details.tabId });
      } catch {
        // content script not ready on this document yet
      }
      await injectPageHook(details.tabId);
      await injectConsolePatch(details.tabId);
    })();
  };

  chrome.webNavigation.onCommitted.addListener((details) => {
    if (details.frameId !== 0) return;
    handleNavigate(
      {
        tabId: details.tabId,
        frameId: details.frameId,
        url: details.url,
        transitionType: details.transitionType,
      },
      'webNavigation',
    );
  });
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  void (async () => {
    try {
      switch (message.type) {
        case 'START_CAPTURE': {
          sendResponse(await startCapture(message.tabId));
          break;
        }
        case 'STOP_CAPTURE': {
          sendResponse(await stopCapture(message.tabId));
          break;
        }
        case 'GET_SESSION': {
          sendResponse({ ok: true, session: await getSession() });
          break;
        }
        case 'CLEAR_SESSION': {
          await setSession(null);
          sendResponse({ ok: true, session: null });
          break;
        }
        case 'LOG_EVENT': {
          const tabId = message.tabId ?? sender.tab?.id;
          if (tabId === undefined) {
            sendResponse({ ok: false, error: 'Missing tab id' });
            break;
          }
          await appendLogEntry(tabId, message.entry);
          sendResponse({ ok: true });
          break;
        }
        case 'CAPTURE_STATUS': {
          const session = await getSession();
          const isCapturing = Boolean(
            session?.isCapturing && session.tabId === message.tabId,
          );
          sendResponse({ ok: true, session: isCapturing ? session : null });
          break;
        }
        default:
          sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  })();
  return true;
});

setupWebNavigation();
