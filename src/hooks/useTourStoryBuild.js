import { useEffect, useRef, useState } from 'react';
import { canGenerate } from '@/lib/access';
import { needsFullContent } from '@/lib/upgradeTourContent';
import { isStoryPending } from '@/lib/stopContent';
import joinStoryBuild from '@/lib/storyBuildJobs';

export default function useTourStoryBuild({ tour, stops, user, ready, onSaved, focusStopId }) {
  const [status, setStatus] = useState(null);
  const [revision, setRevision] = useState(0);
  const attempted = useRef(new Set());
  const active = useRef(null);
  const latest = useRef({ onSaved });
  latest.current = { onSaved };
  const key = tour?.id && user?.id ? `${user.id}:${tour.id}` : null;
  const canBuild = Boolean(user && canGenerate(user));

  useEffect(() => {
    attempted.current = new Set();
    setStatus(null);
    return () => { active.current?.unsubscribe?.(); active.current = null; };
  }, [key]);

  useEffect(() => {
    // Loading access is not a free-plan decision. Re-evaluate once user arrives.
    if (!ready || !key || !canBuild || active.current) return;
    // A direct stop visit completes all unwritten stories, but must not repeat
    // people-only lookups for every other already-written stop on the tour.
    const workStops = focusStopId && !stops.some(isStoryPending)
      ? stops.filter(stop => stop.id === focusStopId) : stops;
    const pending = workStops.filter(needsFullContent);
    if (!pending.some(stop => !attempted.current.has(stop.id))) return;
    pending.forEach(stop => attempted.current.add(stop.id));
    const run = { key };
    active.current = run;
    setStatus({ key, state: 'running', completed: 0, total: pending.length });
    const job = joinStoryBuild(key, tour, workStops, (completed, total, label, details = {}) => {
      if (active.current !== run) return;
      if (details.stop) latest.current.onSaved([details.stop]);
      setStatus({ key, state: 'running', completed, total, label, failed: details.failed || 0 });
    });
    run.unsubscribe = job.unsubscribe;
    job.promise.then(result => {
      if (active.current !== run) return;
      if (result?.stops) latest.current.onSaved(result.stops);
      const remaining = Math.max(0, (result?.total || 0) - (result?.completed || 0));
      setStatus({
        key, state: !result || result.complete ? 'complete' : 'paused',
        completed: result?.completed || 0, total: result?.total || 0,
        failed: result?.failedStops?.length || 0, reason: result?.error?.reason,
        message: result?.complete ? undefined : result?.error?.message || `${remaining} stops still need attention. ${result?.failedStops?.[0]?.message || 'Saved stories are kept; resume to finish the unfinished work.'}`,
      });
    }).catch(error => {
      if (active.current !== run) return;
      setStatus(previous => ({ ...previous, key, state: 'paused', reason: error.reason, message: error.message }));
    }).finally(() => {
      job.unsubscribe();
      if (active.current === run) active.current = null;
    });
  }, [ready, key, canBuild, tour, stops, revision, focusStopId]);

  const retry = () => { attempted.current.clear(); setRevision(value => value + 1); };
  const checking = ready && !user && stops.some(needsFullContent);
  return {
    status: checking ? { state: 'checking' } : canBuild && status?.key === key ? status : null,
    retry,
  };
}