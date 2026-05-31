/**
 * Runs in page MAIN world via chrome.scripting.executeScript.
 * Must be fully self-contained (no imports).
 */
function patchConsoleInPageMainWorld(): void {
  type PatchWindow = Window & { __DEBUGTRAIL_CONSOLE_PATCHED__?: boolean };
  const pageWindow = window as PatchWindow;

  function postInternal(eventType: string, message: string): void {
    window.postMessage(
      {
        source: 'DEBUGTRAIL',
        type: 'DEBUGTRAIL_INTERNAL',
        eventType,
        message,
        url: window.location.href,
        timestamp: Date.now(),
      },
      '*',
    );
  }

  postInternal('INJECTED_SCRIPT_READY', 'Injected console patch script is running');

  if (pageWindow.__DEBUGTRAIL_CONSOLE_PATCHED__) {
    return;
  }

  const originalLog = console.log.bind(console);
  const originalWarn = console.warn.bind(console);
  const originalError = console.error.bind(console);

  function serializeArgs(args: unknown[]): string {
    return args
      .map((arg) => {
        try {
          if (arg instanceof Error) {
            return arg.stack || arg.message;
          }
          if (typeof arg === 'object') {
            return JSON.stringify(arg);
          }
          return String(arg);
        } catch {
          return String(arg);
        }
      })
      .join(' ');
  }

  function sendConsoleEvent(eventType: 'LOG' | 'WARN' | 'ERROR', args: unknown[]): void {
    window.postMessage(
      {
        source: 'DEBUGTRAIL',
        type: 'DEBUGTRAIL_CONSOLE_EVENT',
        eventType,
        message: serializeArgs(args),
        url: window.location.href,
        timestamp: Date.now(),
      },
      '*',
    );
  }

  console.log = (...args: unknown[]) => {
    sendConsoleEvent('LOG', args);
    originalLog(...args);
  };

  console.warn = (...args: unknown[]) => {
    sendConsoleEvent('WARN', args);
    originalWarn(...args);
  };

  console.error = (...args: unknown[]) => {
    sendConsoleEvent('ERROR', args);
    originalError(...args);
  };

  pageWindow.__DEBUGTRAIL_CONSOLE_PATCHED__ = true;

  postInternal('CONSOLE_PATCH_INSTALLED', 'console.log/warn/error patched');
}

function isPageHookListenersInstalled(): boolean {
  return Boolean(
    (window as Window & { __DEBUGTRAIL_HOOK_LISTENERS__?: boolean }).__DEBUGTRAIL_HOOK_LISTENERS__,
  );
}

/** Inject listener/history/navigation hooks (page-hook.js). */
export async function injectPageHook(tabId: number): Promise<boolean> {
  try {
    const [check] = await chrome.scripting.executeScript({
      target: { tabId },
      func: isPageHookListenersInstalled,
      world: 'MAIN',
    });
    if (check?.result) {
      return true;
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['page-hook.js'],
      world: 'MAIN',
    });
    return true;
  } catch {
    return false;
  }
}

/** Inject console.log/warn/error wrappers (inline MAIN-world function). */
export async function injectConsolePatch(tabId: number): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: patchConsoleInPageMainWorld,
      world: 'MAIN',
    });
    return true;
  } catch {
    return false;
  }
}
