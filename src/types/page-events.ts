import type { ConsoleLevel } from './session';
import { PAGE_HOOK_SOURCE } from '../lib/constants';

/** Payload posted from page-hook (MAIN world) to the content script. */
export type PageHookEventKind =
  | 'console'
  | 'error'
  | 'unhandledrejection'
  | 'url_change'
  | 'navigation_imminent';

export interface PageHookEvent {
  source: typeof PAGE_HOOK_SOURCE;
  kind: PageHookEventKind;
  level?: ConsoleLevel;
  message?: string;
  stack?: string;
  url?: string;
  line?: number;
  column?: number;
  fromUrl?: string;
  toUrl?: string;
}

export function isPageHookEvent(data: unknown): data is PageHookEvent {
  return (
    typeof data === 'object' &&
    data !== null &&
    'source' in data &&
    (data as PageHookEvent).source === PAGE_HOOK_SOURCE &&
    'kind' in data &&
    typeof (data as PageHookEvent).kind === 'string'
  );
}
