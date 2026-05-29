/**
 * Runs in the page's JS world (not the content-script isolated world).
 * Must not use chrome.* APIs.
 * Wrapped in an IIFE so reinjection never redeclares top-level bindings.
 */

(() => {
  type WindowWithPatchFlag = Window & { __DEBUGTRAIL_CONSOLE_PATCHED__?: boolean };

  const pageWindow = window as WindowWithPatchFlag;
  if (pageWindow.__DEBUGTRAIL_CONSOLE_PATCHED__) {
    return;
  }
  pageWindow.__DEBUGTRAIL_CONSOLE_PATCHED__ = true;

  /** Must match PAGE_HOOK_SOURCE in src/lib/constants.ts */
  const MESSAGE_SOURCE = 'debugtrail-page-hook';

  type HookLevel = 'log' | 'warn' | 'error';

  interface PageEvent {
    source: typeof MESSAGE_SOURCE;
    kind:
      | 'console'
      | 'error'
      | 'unhandledrejection'
      | 'url_change'
      | 'navigation_imminent';
    level?: HookLevel;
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

  function patchConsole(): void {
    const levels: HookLevel[] = ['log', 'warn', 'error'];
    for (const level of levels) {
      const nativeMethod = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        postEvent({ kind: 'console', level, message: serializeArgs(args) });
        nativeMethod(...args);
      };
    }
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

  patchConsole();
  patchErrors();
  patchHistory();
  patchNavigationImminent();
})();
