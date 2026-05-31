/** Messages posted from the page-context console patch (source: DEBUGTRAIL). */
export type DebugTrailConsoleEventType = 'LOG' | 'WARN' | 'ERROR';

export interface DebugTrailConsoleEvent {
  source: 'DEBUGTRAIL';
  type: 'DEBUGTRAIL_CONSOLE_EVENT';
  eventType: DebugTrailConsoleEventType;
  message: string;
  url: string;
  timestamp: number;
}

export interface DebugTrailInternalEvent {
  source: 'DEBUGTRAIL';
  type: 'DEBUGTRAIL_INTERNAL';
  eventType: string;
  message: string;
  url?: string;
  timestamp: number;
}

export type DebugTrailPageMessage = DebugTrailConsoleEvent | DebugTrailInternalEvent;

export function isDebugTrailPageMessage(data: unknown): data is DebugTrailPageMessage {
  if (typeof data !== 'object' || data === null) return false;
  const msg = data as Record<string, unknown>;
  return (
    msg.source === 'DEBUGTRAIL' &&
    (msg.type === 'DEBUGTRAIL_CONSOLE_EVENT' || msg.type === 'DEBUGTRAIL_INTERNAL')
  );
}
