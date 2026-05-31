import { useCallback, useEffect, useState } from 'react';
import { sendMessage } from '../lib/messaging';
import { STORAGE_KEY } from '../types/messages';
import type { CaptureSession, ExportPayload, LogEntry } from '../types/session';

const EXTENSION_VERSION = '0.1.0';

/** Hide DEBUGTRAIL_INTERNAL diagnostics in popup once console capture is verified. */
const HIDE_INTERNAL_DIAGNOSTICS = true;

function levelColor(entry: LogEntry): string {
  if (entry.type === 'internal') return 'text-zinc-500';
  if (entry.type === 'error' || entry.type === 'unhandledrejection') return 'text-red-400';
  if (entry.level === 'warn') return 'text-amber-400';
  if (entry.level === 'error') return 'text-red-400';
  if (entry.type === 'url_change') return 'text-sky-400';
  if (entry.type === 'navigation_imminent') return 'text-violet-400';
  return 'text-zinc-300';
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  });
}

function entryLabel(entry: LogEntry): string {
  if (entry.type === 'internal') return 'DEBUGTRAIL_INTERNAL';
  if (entry.type === 'console' && entry.level) {
    if (entry.level === 'log') return 'LOG';
    if (entry.level === 'warn') return 'WARN';
    if (entry.level === 'error') return 'ERROR';
  }
  return (entry.level ?? entry.type).toUpperCase();
}

export default function App() {
  const [session, setSession] = useState<CaptureSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await sendMessage({ type: 'GET_SESSION' });
      if (res.ok) setSession(res.session ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load session');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      area: string,
    ) => {
      if (area === 'local' && changes[STORAGE_KEY]) {
        setSession((changes[STORAGE_KEY].newValue as CaptureSession) ?? null);
      }
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, [refresh]);

  const getActiveTabId = async (): Promise<number> => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab');
    return tab.id;
  };

  const handleStart = async () => {
    setLoading(true);
    setError(null);
    try {
      const tabId = await getActiveTabId();
      const res = await sendMessage({ type: 'START_CAPTURE', tabId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSession(res.session ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Start failed');
    } finally {
      setLoading(false);
    }
  };

  const handleStop = async () => {
    setLoading(true);
    setError(null);
    try {
      const tabId = await getActiveTabId();
      const res = await sendMessage({ type: 'STOP_CAPTURE', tabId });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setSession(res.session ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Stop failed');
    } finally {
      setLoading(false);
    }
  };

  const handleClear = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await sendMessage({ type: 'CLEAR_SESSION' });
      if (res.ok) setSession(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Clear failed');
    } finally {
      setLoading(false);
    }
  };

  const handleExport = () => {
    if (!session) return;
    const payload: ExportPayload = {
      exportedAt: new Date().toISOString(),
      extension: 'DebugTrail',
      version: EXTENSION_VERSION,
      session,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `debugtrail-${session.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const capturing = session?.isCapturing ?? false;
  const entries = [...(session?.entries ?? [])]
    .filter((entry) => !(HIDE_INTERNAL_DIAGNOSTICS && entry.type === 'internal'))
    .reverse();

  return (
    <div className="flex min-h-[480px] flex-col p-4">
      <header className="mb-3 border-b border-zinc-800 pb-3">
        <h1 className="text-lg font-semibold tracking-tight">DebugTrail</h1>
        <p className="mt-1 text-xs text-zinc-500">Console, errors &amp; redirect trail</p>
      </header>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            capturing ? 'bg-emerald-900/60 text-emerald-300' : 'bg-zinc-800 text-zinc-400'
          }`}
        >
          {capturing ? 'Capturing' : 'Idle'}
        </span>
        {session && (
          <span className="truncate text-xs text-zinc-500" title={session.latestUrl}>
            {session.latestUrl}
          </span>
        )}
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleStart()}
          disabled={loading || capturing}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
        >
          Start Capture
        </button>
        <button
          type="button"
          onClick={() => void handleStop()}
          disabled={loading || !capturing}
          className="rounded-md bg-zinc-700 px-3 py-1.5 text-sm font-medium hover:bg-zinc-600 disabled:opacity-40"
        >
          Stop Capture
        </button>
        <button
          type="button"
          onClick={handleExport}
          disabled={!session || session.entries.length === 0}
          className="rounded-md border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-900 disabled:opacity-40"
        >
          Export JSON
        </button>
        <button
          type="button"
          onClick={() => void handleClear()}
          disabled={loading || !session}
          className="rounded-md border border-zinc-800 px-3 py-1.5 text-sm text-zinc-500 hover:bg-zinc-900 disabled:opacity-40"
        >
          Clear
        </button>
      </div>

      {error && (
        <p className="mb-2 rounded-md bg-red-950/50 px-2 py-1.5 text-xs text-red-300">{error}</p>
      )}

      {session && session.redirectTrail.length > 0 && (
        <section className="mb-3 rounded-md border border-zinc-800 bg-zinc-900/50 p-2">
          <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">
            Redirect trail ({session.redirectTrail.length})
          </h2>
          <ul className="max-h-20 space-y-1 overflow-y-auto text-xs text-zinc-400">
            {session.redirectTrail.map((step, i) => (
              <li key={`${step.timestamp}-${i}`} className="truncate" title={step.toUrl}>
                {formatTime(step.timestamp)} · {step.fromUrl} → {step.toUrl}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex min-h-0 flex-1 flex-col">
        <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-500">
          Logs ({session?.entries.length ?? 0})
        </h2>
        <ul className="flex-1 space-y-1 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-900/30 p-2">
          {entries.length === 0 && (
            <li className="py-8 text-center text-sm text-zinc-600">
              No logs yet. Start capture and use the page console.
            </li>
          )}
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="rounded border border-zinc-800/80 bg-zinc-950/80 px-2 py-1.5 text-xs"
            >
              <div className="flex items-baseline gap-2">
                <span className="shrink-0 font-mono text-zinc-600">{formatTime(entry.timestamp)}</span>
                <span className={`shrink-0 uppercase ${levelColor(entry)}`}>
                  {entryLabel(entry)}
                </span>
              </div>
              <p className={`mt-0.5 break-all ${levelColor(entry)}`}>{entry.message}</p>
              {entry.stack && (
                <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap text-[10px] text-zinc-500">
                  {entry.stack}
                </pre>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
