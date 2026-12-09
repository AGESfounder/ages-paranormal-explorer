import React from 'react';
import { Loader2, Hammer, CheckCircle2, AlertTriangle, Square } from 'lucide-react';
import useEmptyTourRun, { TARGET_TOURS } from '@/hooks/useEmptyTourRun';
import useWakeLock from '@/hooks/useWakeLock';

// Builds the area tours that were created without any stops, one at a time
// through the app's own pipeline. The run is meant to be started and left
// alone: it keeps its place if the page is reloaded or closed and reopened.
export default function EmptyTourBuilder() {
  const { empty, running, current, results, built, target, run, stop } = useEmptyTourRun();
  // An overnight run has to outlast the device's screen timeout, so the screen
  // is held awake only while builds are actually running.
  useWakeLock(running);

  if (!empty) return null;
  // A fresh click always aims at a full run of the next empty tours.
  const next = Math.min(TARGET_TOURS, empty.length);
  if (!running && results.length === 0 && empty.length === 0) return null;

  return (
    <div className="mb-4 p-3 rounded-lg border border-border/40 bg-card/40 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-heading uppercase tracking-wider text-primary">Empty Area Tours</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {empty.length} area {empty.length === 1 ? 'tour has' : 'tours have'} no stops yet.
            {running
              ? ` Building one at a time — ${built} of ${target} done. Leave this page open; if it closes, the run picks up here when you come back.`
              : next > 0
                ? ` The overnight run builds ${next} of them, one at a time.`
                : ' All caught up.'}
          </p>
        </div>
        {running ? (
          <button
            onClick={stop}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border/60 text-muted-foreground font-heading text-[10px] uppercase tracking-wider hover:text-destructive hover:border-destructive/50 transition-colors"
          >
            <Square className="w-3.5 h-3.5" />
            Stop
          </button>
        ) : next > 0 ? (
          <button
            onClick={() => run(TARGET_TOURS)}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-primary-foreground font-heading text-[10px] uppercase tracking-wider hover:bg-primary/80 transition-colors"
          >
            <Hammer className="w-3.5 h-3.5" />
            Build {next}
          </button>
        ) : null}
      </div>

      {current && (
        <p className="text-[11px] text-foreground/80 truncate flex items-center gap-1.5">
          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          Building {current.title} — {current.city}, {current.state}
        </p>
      )}

      {results.length > 0 && (
        <ul className="space-y-1 max-h-48 overflow-y-auto toolkit-scroll pr-1">
          {results.map((r) => (
            <li key={r.id} className="flex items-start gap-1.5 text-[11px]">
              {r.ok
                ? <CheckCircle2 className="w-3 h-3 mt-0.5 shrink-0 text-green-400" />
                : <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0 text-yellow-500" />}
              <span className={r.ok ? 'text-foreground/80' : 'text-yellow-400'}>
                <span className="truncate">{r.title}</span> — {r.ok ? `${r.stops} stops built` : r.error}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}