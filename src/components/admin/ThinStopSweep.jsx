import React from 'react';
import { BookOpen, CheckCircle2, AlertTriangle, Square } from 'lucide-react';
import useThinStopSweep, { SWEEP_TARGET } from '@/hooks/useThinStopSweep';

// Admin control for the tours built before a build finished its own content.
// It finds every tour still carrying summary-length stops and completes their
// write-ups here, so no visitor of any plan ever meets a skeleton stop.
export default function ThinStopSweep() {
  const { pending, running, current, progress, done, failures, run, stop } = useThinStopSweep();

  const remaining = pending ? pending.length : null;
  const allClear = !running && pending !== null && pending.length === 0;

  return (
    <div className="mb-4 p-3 rounded-lg border border-border/40 bg-card/40 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-heading uppercase tracking-wider text-primary flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" /> Story Pending Stops
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {running
              ? current
                ? `Finishing "${current.title}" — ${progress.completed} of ${progress.total || '…'} stops. ${done} of ${SWEEP_TARGET} done.`
                : 'Checking every tour for summary-length stops…'
              : remaining !== null
                  ? `${remaining} ${remaining === 1 ? 'tour still has' : 'tours still have'} summary-length stops. A run finishes ${SWEEP_TARGET} of them.`
                  : `Finds every tour still carrying summary-length stops and finishes up to ${SWEEP_TARGET} of them. Leave the page open while it runs.`}
          </p>
        </div>
        {running ? (
          <button
            onClick={stop}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border/60 text-muted-foreground font-heading text-[10px] uppercase tracking-wider hover:text-destructive hover:border-destructive/50 transition-colors"
          >
            <Square className="w-3.5 h-3.5" /> Stop
          </button>
        ) : (
          <button
            onClick={run}
            className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary/10 border border-primary/40 text-primary font-heading text-[10px] uppercase tracking-wider hover:bg-primary/20 transition-colors"
          >
            Scan &amp; Complete
          </button>
        )}
      </div>

      {!running && pending !== null && pending.length > 0 && (
        <p className="text-[10px] text-muted-foreground flex items-center gap-1">
          <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
          {pending.length} remaining. Run it again to continue where this one stopped.
        </p>
      )}

      {failures.length > 0 && (
        <div className="pt-1 border-t border-border/40 space-y-1">
          {failures.map((f, i) => (
            <p key={`${f.title}-${i}`} className="text-[10px] text-amber-400">
              {f.title}: {f.message}
            </p>
          ))}
        </div>
      )}

      {allClear && (
        <p className="text-[10px] text-emerald-400 flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" /> All tours complete.
        </p>
      )}
    </div>
  );
}