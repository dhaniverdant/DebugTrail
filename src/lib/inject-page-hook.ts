type PageWindowWithPatchFlag = Window & { __DEBUGTRAIL_CONSOLE_PATCHED__?: boolean };

function isPageHookAlreadyPatched(): boolean {
  return Boolean((window as PageWindowWithPatchFlag).__DEBUGTRAIL_CONSOLE_PATCHED__);
}

/** Inject page-world hook via scripting API (works when <script src> is blocked by CSP). */
export async function injectPageHook(tabId: number): Promise<boolean> {
  try {
    const [check] = await chrome.scripting.executeScript({
      target: { tabId },
      func: isPageHookAlreadyPatched,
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
