import { useCallback, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { loadThinStopTours } from '@/lib/thinStopSweep';
import upgradeTourContent from '@/lib/upgradeTourContent';

// How many tours one run completes before it stops and reports, so a large
// backlog is worked through in visible chunks instead of one endless job.
export const SWEEP_TARGET = 20;

// Completes the write-ups of tours that predate build-time content. Runs one
// tour at a time through the same pass a build now uses, and reports every
// failure (energy, connection) instead of silently leaving a tour thin.
export default function useThinStopSweep() {
  const [pending, setPending] = useState(null);
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState(null);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [done, setDone] = useState(0);
  const [failures, setFailures] = useState([]);
  const runningRef = useRef(false);
  const stopRef = useRef(false);

  const refresh = useCallback(async () => {
    const tours = await loadThinStopTours();
    setPending(tours);
    return tours;
  }, []);

  const run = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    stopRef.current = false;
    setRunning(true);
    setDone(0);
    setFailures([]);
    setCurrent(null);
    try {
      const queue = await refresh();
      let finished = 0;
      for (const tour of queue) {
        if (finished >= SWEEP_TARGET || stopRef.current) break;
        setCurrent(tour);
        setProgress({ completed: 0, total: 0 });
        try {
          const page = await base44.entities.TourStop.filter(
            { tour_id: tour.id },
            { sort: 'stop_number', limit: 100 }
          );
          const result = await upgradeTourContent(tour, page.items || [], (completed, total) =>
            setProgress({ completed, total })
          );
          if (!result || result.complete) {
            finished++;
            setDone(finished);
          } else {
            setFailures((prev) => [
              ...prev,
              { title: tour.title, message: 'The pass stopped before every stop was finished.' },
            ]);
          }
        } catch (error) {
          setFailures((prev) => [
            ...prev,
            {
              title: tour.title,
              message: error?.response?.data?.error || error?.message || 'This tour could not be completed.',
            },
          ]);
        }
      }
    } finally {
      setCurrent(null);
      setRunning(false);
      runningRef.current = false;
      await refresh().catch(() => {});
    }
  }, [refresh]);

  const stop = useCallback(() => {
    stopRef.current = true;
  }, []);

  return { pending, running, current, progress, done, failures, run, stop };
}