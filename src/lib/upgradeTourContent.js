import { base44 } from '@/api/base44Client';
import { enrichTourStops } from '@/lib/enrichStops';
import { STOP_CONTENT_VERSION, needsPeopleLookup, isStoryPending } from '@/lib/stopContent';

// A build only writes a short summary for each stop. The full history and
// paranormal write-ups are supposed to be filled in afterwards — but that used
// to happen only when a person opened that individual stop, so a tour could sit
// at summary length forever and a single short stop could never fix itself.
//
// Opening the TOUR now fills in every stop that is still short, in one pass, so
// the tour as a whole leaves the summary state. The tour is stamped with the
// current content version only once every stop is complete: a pass cut short by
// energy or a dropped connection retries on the next open instead of leaving
// the tour marked as done.
const THIN_THRESHOLD = 600;

const isTourStop = (s) => s.stop_type !== 'parking' && s.stop_type !== 'shuttle';

// A stop still needs work when either write-up is only a summary, or when the
// notable people behind it were never extracted — up to three strikes.
export const needsFullContent = (s) =>
  isTourStop(s) &&
  ((s.historical_info || '').trim().length < THIN_THRESHOLD ||
    (s.paranormal_info || '').trim().length < THIN_THRESHOLD ||
    needsPeopleLookup(s));

// Returns { stops, complete } when it ran, or null when nothing was needed.
// Throws when the plan/energy gate refuses — callers treat that as "not now".
// A validated tour is filled too: only stops still at summary length are
// rewritten, so finished human-approved write-ups are never replaced.
export default async function upgradeTourContent(tour, stops, onProgress) {
  if (!tour) return null;
  if (!(stops || []).some(needsFullContent)) return null;
  const result = await enrichTourStops(tour, stops, onProgress);
  // A successful empty people lookup is finished work for this visit, not a
  // failed story. Its remaining strikes are reserved for later visits.
  const complete = !result.enrichedStops.some(isStoryPending) && !result.failedStops.length && !result.error;
  if (complete) {
    await base44.entities.Tour.update(tour.id, { content_version: STOP_CONTENT_VERSION });
  }
  return { ...result, stops: result.enrichedStops, complete };
}