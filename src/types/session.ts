export type LogEntryType =
  | 'console'
  | 'error'
  | 'unhandledrejection'
  | 'url_change'
  | 'navigation_imminent'
  | 'internal';

export type ConsoleLevel = 'log' | 'warn' | 'error';

export interface RedirectStep {
  timestamp: number;
  fromUrl: string;
  toUrl: string;
  transitionType?: string;
  source: 'webNavigation' | 'history' | 'beforeunload';
}

export interface LogEntry {
  id: string;
  timestamp: number;
  type: LogEntryType;
  level?: ConsoleLevel;
  message: string;
  stack?: string;
  url: string;
  line?: number;
  column?: number;
}

export interface CaptureSession {
  id: string;
  tabId: number;
  startedAt: number;
  endedAt?: number;
  isCapturing: boolean;
  initialUrl: string;
  latestUrl: string;
  redirectTrail: RedirectStep[];
  entries: LogEntry[];
}

export interface ExportPayload {
  exportedAt: string;
  extension: 'DebugTrail';
  version: string;
  session: CaptureSession;
}
