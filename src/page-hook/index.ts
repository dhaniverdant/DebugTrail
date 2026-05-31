/**
 * Runs in the page's JS world (not the content-script isolated world).
 * Must not use chrome.* APIs.
 * Console patching is handled separately by injectConsolePatch() in the background.
 */

(() => {
  type WindowWithListenerFlag = Window & { __DEBUGTRAIL_HOOK_LISTENERS__?: boolean };

  const pageWindow = window as WindowWithListenerFlag;
  if (pageWindow.__DEBUGTRAIL_HOOK_LISTENERS__) {
    return;
  }

  /** Must match PAGE_HOOK_SOURCE in src/lib/constants.ts */
  const MESSAGE_SOURCE = 'debugtrail-page-hook';

  interface PageEvent {
    source: typeof MESSAGE_SOURCE;
    kind:
      | 'console'
      | 'error'
      | 'unhandledrejection'
      | 'url_change'
      | 'navigation_imminent';
    level?: 'log' | 'warn' | 'error';
    message?: string;
    stack?: string;
    url?: string;
    line?: number;
    column?: number;
    fromUrl?: string;
    toUrl?: string;
  }

  function postEvent(event: Omit<PageEvent, 'source' | 'url'> & { url?: string }): void {
    const payload: PageEvent = {
      source: MESSAGE_SOURCE,
      url: window.location.href,
      ...event,
    };
    window.postMessage(payload, '*');
    try {
      document.documentElement?.dispatchEvent(
        new CustomEvent(MESSAGE_SOURCE, {
          detail: payload,
          bubbles: true,
          composed: true,
        }),
      );
    } catch {
      // document may not exist yet at document_start
    }
  }

  function serializeArgs(args: unknown[]): string {
    return args
      .map((arg) => {
        if (arg === undefined) return 'undefined';
        if (arg === null) return 'null';
        if (typeof arg === 'string') return arg;
        if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
        try {
          return JSON.stringify(arg);
        } catch {
          return String(arg);
        }
      })
      .join(' ');
  }

  function patchErrors(): void {
    window.addEventListener(
      'error',
      (event) => {
        postEvent({
          kind: 'error',
          message: event.message || String(event.error),
          stack: event.error instanceof Error ? event.error.stack : undefined,
          line: event.lineno,
          column: event.colno,
        });
      },
      true,
    );

    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      const message =
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : serializeArgs([reason]);
      postEvent({
        kind: 'unhandledrejection',
        message,
        stack: reason instanceof Error ? reason.stack : undefined,
      });
    });
  }

  function patchHistory(): void {
    const nativePushState = history.pushState.bind(history);
    const nativeReplaceState = history.replaceState.bind(history);

    history.pushState = function (...args) {
      const fromUrl = window.location.href;
      nativePushState(...args);
      postEvent({
        kind: 'url_change',
        fromUrl,
        toUrl: window.location.href,
        message: `pushState → ${window.location.href}`,
      });
    };

    history.replaceState = function (...args) {
      const fromUrl = window.location.href;
      nativeReplaceState(...args);
      postEvent({
        kind: 'url_change',
        fromUrl,
        toUrl: window.location.href,
        message: `replaceState → ${window.location.href}`,
      });
    };

    window.addEventListener('popstate', () => {
      postEvent({
        kind: 'url_change',
        toUrl: window.location.href,
        message: `popstate → ${window.location.href}`,
      });
    });
  }

  function patchNavigationImminent(): void {
    const notify = () => {
      postEvent({
        kind: 'navigation_imminent',
        message: `Leaving ${window.location.href}`,
        toUrl: document.visibilityState === 'hidden' ? '(unknown)' : window.location.href,
      });
    };
    window.addEventListener('beforeunload', notify);
    window.addEventListener('pagehide', notify);
  }

  patchErrors();
  patchHistory();
  patchNavigationImminent();

  pageWindow.__DEBUGTRAIL_HOOK_LISTENERS__ = true;
})();
