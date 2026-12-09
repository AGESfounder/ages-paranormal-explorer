import { useCallback, useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import buildTourStops from '@/lib/buildTourStops';

export const TARGET_TOURS = 25;
const STORAGE_KEY = 'ages_empty_tour_run';

// Every area tour that has no stops yet and has not been human-validated.
export async function loadEmptyAreaTours() {
  const tours = [];
  let cursor = null;
  for (let i = 0; i < 10; i++) {
    const page = await base44.entities.Tour.list({ sort: 'created_date', limit: 200, ...(cursor ? { cursor } : {}) });
    tours.push(...(page.items || []));
    if (!page.has_more) break;
    cursor = page.next_cursor;
  }
  const withStops = new Set();
  let sc = null;
  for (let i = 0; i < 40; i++) {
    const page = await base44.entities.TourStop.list({ limit: 200, ...(sc ? { cursor: sc } : {}) });
    (page.items || []).forEach((s) => withStops.add(s.tour_id));
    if (!page.has_more) break;
    sc = page.next_cursor;
  }
  return tours.filter((t) => t.tour_category === 'area' && t.verified !== true && !withStops.has(t.id));
}

// A run outlives the tab: how many tours it finished and which ones it already
// tried are kept here, so reopening the page continues the run instead of
// starting over or retrying a tour that cannot be built.
const readProgress = () => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { return null; }
};
const writeProgress = (value) => {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* Private mode: the run still works, it just cannot resume. */ }
};

export default function useEmptyTourRun() {
  const [empty, setEmpty] = useState(null);
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState(null);
  const [results, setResults] = useState([]);
  const [built, setBuilt] = useState(0);
  const [target, setTarget] = useState(TARGET_TOURS);
  const runningRef = useRef(false);
  const stopRef = useRef(false);
  const startedRef = useRef(false);

  const refresh = useCallback(async () => {
    const list = await loadEmptyAreaTours();
    setEmpty(list);
    return list;
  }, []);

  // One tour at a time, in creation order, until the target is met or nothing
  // empty is left. A failed tour is recorded and skipped so it can never stall
  // the run; a failure never counts toward the target.
  const run = useCallback(async (targetCount, prior = null) => {
    if (runningRef.current) return;
    runningRef.current = true;
    stopRef.current = false;
    setRunning(true);
    setTarget(targetCount);
    const attempted = new Set(prior?.attempted || []);
    let done = prior?.built || 0;
    const startedAt = prior?.started_at || new Date().toISOString();
    if (!prior) setResults([]);
    setBuilt(done);
    writeProgress({ target: targetCount, built: done, attempted: [...attempted], started_at: startedAt });

    const queue = await refresh();
    for (const tour of queue) {
      if (done >= targetCount || stopRef.current) break;
      if (attempted.has(tour.id)) continue;
      attempted.add(tour.id);
      setCurrent(tour);
      try {
        const result = await buildTourStops(tour);
        const stops = (result?.stops || []).filter((s) => s.stop_type !== 'parking').length;
        setResults((prev) => [...prev, { id: tour.id, title: tour.title, ok: true, stops }]);
        done += 1;
      } catch (error) {
        setResults((prev) => [...prev, {
          id: tour.id,
          title: tour.title,
          ok: false,
          error: error?.response?.data?.error || error?.message || 'Build failed',
        }]);
      }
      setBuilt(done);
      writeProgress({ target: targetCount, built: done, attempted: [...attempted], started_at: startedAt });
    }

    setCurrent(null);
    runningRef.current = false;
    setRunning(false);
    writeProgress(null);
    await refresh();
  }, [refresh]);

  const stop = useCallback(() => { stopRef.current = true; }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    const prior = readProgress();
    if (prior && prior.built < prior.target) run(prior.target, prior);
    else refresh();
  }, [run, refresh]);

  return { empty, running, current, results, built, target, run, stop };
}