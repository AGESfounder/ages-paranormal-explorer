import React from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

export default function StoryBuildProgress({ status, onRetry }) {
  if (!status) return null;
  const working = status.state === 'running' || status.state === 'checking';
  const complete = status.state === 'complete';
  const needsEnergy = ['energy', 'insufficient'].includes(status.reason);
  return (
    <div role="status" aria-live="polite" aria-busy={working} className="rounded-xl border border-primary/30 bg-primary/5 p-3 space-y-2">
      <p className="flex items-center gap-2 text-xs font-heading text-primary">
        {working && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
        {status.state === 'checking' ? 'Checking story-build access…' : working ? 'Be Patient: Complex Tour Build in Progress…' : complete ? 'Full stop stories saved' : 'Story build needs attention'}
      </p>
      <p className="text-xs text-muted-foreground">
        {working ? (status.label ? `Writing expanded details: ${status.label}` : 'Preparing the unfinished stop stories. Keep this screen open while they are saved.') : status.message || 'Every stop has its full history and paranormal account saved.'}
      </p>
      {status.total > 0 && <p className="text-xs text-foreground">{status.completed || 0} of {status.total} stops saved{status.failed > 0 ? ` · ${status.failed} not saved` : ''}</p>}
      {!working && !complete && (
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" onClick={onRetry} className="min-h-[44px] text-xs text-primary underline underline-offset-4">Resume Story Build</button>
          {(needsEnergy || status.reason === 'plan') && <Link to="/dashboard" className="inline-flex min-h-[44px] items-center text-xs text-primary underline underline-offset-4">{needsEnergy ? 'Get More Energy' : 'View Generation Plans'}</Link>}
        </div>
      )}
    </div>
  );
}