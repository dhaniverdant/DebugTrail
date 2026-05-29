import { STORAGE_KEY } from '../types/messages';
import type { CaptureSession } from '../types/session';

export const MAX_ENTRIES = 500;

export async function getSession(): Promise<CaptureSession | null> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const session = result[STORAGE_KEY] as CaptureSession | undefined;
  return session ?? null;
}

export async function setSession(session: CaptureSession | null): Promise<void> {
  if (session === null) {
    await chrome.storage.local.remove(STORAGE_KEY);
    return;
  }
  await chrome.storage.local.set({ [STORAGE_KEY]: session });
}

export function trimEntries(session: CaptureSession): CaptureSession {
  if (session.entries.length <= MAX_ENTRIES) return session;
  return {
    ...session,
    entries: session.entries.slice(-MAX_ENTRIES),
  };
}
