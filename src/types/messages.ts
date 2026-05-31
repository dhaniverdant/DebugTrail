import type { CaptureSession, LogEntry } from './session';

export const STORAGE_KEY = 'debugtrail:session';

export type MessageType =
  | 'START_CAPTURE'
  | 'STOP_CAPTURE'
  | 'GET_SESSION'
  | 'CLEAR_SESSION'
  | 'LOG_EVENT'
  | 'CAPTURE_STATUS'
  | 'IS_CAPTURING'
  | 'INJECT_HOOK';

export interface BaseMessage {
  type: MessageType;
}

export interface StartCaptureMessage extends BaseMessage {
  type: 'START_CAPTURE';
  tabId: number;
}

export interface StopCaptureMessage extends BaseMessage {
  type: 'STOP_CAPTURE';
  tabId: number;
}

export interface GetSessionMessage extends BaseMessage {
  type: 'GET_SESSION';
}

export interface ClearSessionMessage extends BaseMessage {
  type: 'CLEAR_SESSION';
}

export interface LogEventMessage extends BaseMessage {
  type: 'LOG_EVENT';
  tabId?: number;
  entry: Omit<LogEntry, 'id'> & { id?: string };
}

export interface CaptureStatusMessage extends BaseMessage {
  type: 'CAPTURE_STATUS';
  tabId: number;
}

export interface IsCapturingMessage extends BaseMessage {
  type: 'IS_CAPTURING';
  tabId: number;
  isCapturing: boolean;
}

export interface InjectHookMessage extends BaseMessage {
  type: 'INJECT_HOOK';
  tabId: number;
}

export type ExtensionMessage =
  | StartCaptureMessage
  | StopCaptureMessage
  | GetSessionMessage
  | ClearSessionMessage
  | LogEventMessage
  | CaptureStatusMessage
  | IsCapturingMessage
  | InjectHookMessage;

export type MessageResponse =
  | { ok: true; session?: CaptureSession | null }
  | { ok: false; error: string };
