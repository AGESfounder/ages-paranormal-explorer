import { base44 } from '@/api/base44Client';
import { isStoryPending } from '@/lib/stopContent';

// Tours that were built before builds finished their own content still carry
// summary-length stops. They are found by reading the stops once, in pages, so
// the whole library can be checked without opening a single tour — a thin stop
// on a tour nobody has opened yet would otherwise never be noticed.
export async function loadThinStopTours() {
  const thinTourIds = new Set();
  let cursor = null;
  for (let i = 0; i < 60; i++) {
    const page = await base44.entities.TourStop.list({ limit: 200, ...(cursor ? { cursor } : {}) });
    (page.items || []).forEach((stop) => {
      if (isStoryPending(stop)) thinTourIds.add(stop.tour_id);
    });
    if (!page.has_more) break;
    cursor = page.next_cursor;
  }
  if (!thinTourIds.size) return [];
  const ids = [...thinTourIds];
  const tours = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = await base44.entities.Tour.filter({ id: { $in: ids.slice(i, i + 50) } });
    tours.push(...(batch || []));
  }
  // A validated tour's content is frozen, so it is never part of a sweep.
  return tours.filter((tour) => tour.verified !== true);
}