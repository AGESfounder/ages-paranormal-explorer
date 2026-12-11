import { base44 } from '@/api/base44Client';
import { paidGenerate } from '@/lib/paidAi';
import { findExistingTour } from '@/lib/generateTour';
import { haversineMiles } from '@/lib/deviceCapabilities';
import { normalizeAreaTourType } from '@/lib/routeOptimizer';
import { introRules } from '@/lib/tourIntro';

// Phase 1: Try up to AREA_MAX_ATTEMPTS times to create a new Area tour in a
// location that doesn't already have one. Each redundant result adds its city
// to the avoid-list so the next attempt picks somewhere different.
// Phase 2: If every Area attempt is redundant, try once for a Cold Spot tour.
// Phase 3: If that also fails, return existing eligible tours so the UI can suggest one.
const AREA_MAX_ATTEMPTS = 2;
const COLD_SPOT_MAX_ATTEMPTS = 1;

const TOUR_SCHEMA = {
  type: 'object',
  properties: {
    tours: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          tour_category: { type: 'string' },
          city: { type: 'string' },
          state: { type: 'string' },
          tour_type: { type: 'string' },
          description: { type: 'string' },
          introduction: { type: 'string' },
          conclusion: { type: 'string' },
          difficulty: { type: 'string' },
          estimated_duration: { type: 'string' },
          total_distance: { type: 'string' },
          start_location_name: { type: 'string' },
          start_latitude: { type: 'number' },
          start_longitude: { type: 'number' },
          tags: { type: 'array', items: { type: 'string' } },
          safety_info: { type: 'string' },
          best_time: { type: 'string' },
        },
      },
    },
  },
};

const ROUTING_RULES = `
ROUTING & ACCESS RULES — FOLLOW EXACTLY:

1. DISTANCE MINIMIZATION: Minimize distance from stop to stop AND overall tour length. Every consecutive walking stop MUST be ≤0.33 miles from the previous. Arrange stops in the most efficient order possible — shortest total route wins.

2. WALKING TOURS: Walking tours form a logical loop — stops start and end near the same point with no crisscrossing. Route proceeds in an efficient circle so investigators return to their starting point.

3. DRIVING-ONLY TOURS: Stops follow a logical linear progression — each stop advances in a single direction with no doubling back. Minimize total driving distance.

4. MIXED TOURS: The tour can start by driving to a parking area near a walking cluster, then walking stops form a logical loop (≤0.33 miles between stops, returning to that parking area). Remaining driving stops continue in a linear progression. Use this pattern when it makes the most logical sense — drive to where the walking cluster is, walk the loop, then drive to remaining stops. Minimize both walking and driving distances.

5. PUBLIC ACCESS AFTER 7 PM: ALL locations must be publicly accessible after 7 PM. Ghost hunts occur at night. Do NOT use locations that close before 7 PM, have locked gates, or prohibit nighttime access (e.g. national battlefields, state parks closing at sunset, gated cemeteries, museums closing at 5 PM). At minimum, investigators must be able to be outside the building after 7 PM. Verify nighttime access for every location.

6. MOST POPULAR STOPS: Include the most popular, most talked-about paranormal hotspots — the locations where paranormal activity and ghosts have been observed, recorded, and discussed most. Prioritize locations with the richest documented paranormal history and famous ghost sightings. Do NOT include obscure or unknown locations.

Use real locations with documented paranormal history only.`;

/**
 * @typedef {{ originLat?: number, originLng?: number, minMiles?: number, maxMiles?: number, radiusMiles?: number }} NearbyOriginOpts
 * When radiusMiles is set (ZIP search), eligible existing tours are those within
 * that radius. When min/max are set (distance bands), eligible tours fall in band.
 */

async function getExistingTourLocations(originOpts = null) {
  try {
    const tours = await base44.entities.Tour.list('-created_date', 500);
    const locations = [];
    for (const t of tours) {
      // Prefer avoiding only nearby-area cities when an origin is known, so the
      // model is not blocked by far-away historical tours worldwide.
      if (originOpts && Number.isFinite(originOpts.originLat) && Number.isFinite(originOpts.originLng)) {
        if (!Number.isFinite(t.start_latitude) || !Number.isFinite(t.start_longitude)) continue;
        const d = haversineMiles(
          originOpts.originLat,
          originOpts.originLng,
          t.start_latitude,
          t.start_longitude
        );
        const max = originOpts.radiusMiles ?? originOpts.maxMiles ?? 60;
        // Keep a modest buffer so the model avoids near-duplicates just outside the band.
        if (d > max + 15) continue;
      }
      if (t.city && t.state) {
        locations.push(`${t.city.trim()}, ${t.state.trim()}`);
      }
    }
    return locations;
  } catch (e) {
    return [];
  }
}

function buildAvoidText(locations) {
  if (!locations.length) return '';
  const sample = locations.slice(0, 60).map((l) => `"${l}"`).join(', ');
  return `\n\nREDUNDANCY RULE — CRITICAL: The following locations already have tours in the app. Do NOT generate a tour in ANY of these cities/towns: ${sample}${locations.length > 60 ? ' (and others)' : ''}. You MUST pick a DIFFERENT city or town within the specified distance that is NOT in this list. If every location in the distance range is already covered, return an empty tours array.`;
}

function buildPrompt(locationContext, category, avoidLocations) {
  const categoryText = category === 'cold_spot'
    ? 'This is a COLD SPOT tour — a very short tour with only 1-4 stops at ONE specific haunted building, property, or landmark (e.g., a single hotel, asylum, cemetery, bridge, or historic house). Do NOT create a tour of multiple locations scattered around a town or city. All 1-4 stops must be specific areas, rooms, or sections WITHIN that one single location. Set tour_category to "cold_spot". Set tour_type to "walking".'
    : 'This is an AREA tour — walking or close driving, different locations 1-3 miles apart. Set tour_category to "area". Set tour_type to "walking", "driving", or "mixed".';

  return `Generate exactly 1 paranormal tour with a start location ${locationContext}.

Tour category: ${categoryText}

Include:
- title: a creative, spooky tour name
- tour_category: "${category}"
- city: the town/city where the tour starts
- state: full state name
- tour_type: "walking", "driving", or "mixed"
- description: 2-3 compelling sentences about the tour's haunted locations
- introduction: 3-4 paragraphs, rich with dates, specific events, eyewitness accounts and local legends. Introduce the ROUTE, not one property: name at least four of the locations the tour will visit, one or two sentences each, grouped by neighborhood or shared theme, and never let the most famous location take over. Mention "AGES (Accessible Ghost Exploration Solutions) encourages explorers to conduct respectful paranormal investigations while preserving historic locations."${introRules(category)}
- conclusion: closing paragraph ending with "Thank you for exploring with AGES — Accessible Ghost Exploration Solutions. Remember that every legend has a story, every location has a history, and every investigation adds to the mystery."
- difficulty: "easy", "moderate", or "challenging"
- estimated_duration: e.g. "2-3 hours"
- total_distance: e.g. "1.5 miles"
- start_location_name, start_latitude, start_longitude (real coordinates at a location ${locationContext})
- tags: array of relevant tags
- safety_info: important safety notes
- best_time: "Dusk to midnight"

${ROUTING_RULES}${buildAvoidText(avoidLocations)}`;
}

async function attemptGeneration(locationContext, category, avoidLocations) {
  try {
    const result = await paidGenerate({
      prompt: buildPrompt(locationContext, category, avoidLocations),
      response_json_schema: TOUR_SCHEMA,
      model: 'gemini_3_flash',
      add_context_from_internet: true,
    });
    return result.tours?.[0] || null;
  } catch (e) {
    console.error('Tour generation attempt failed:', e);
    return null;
  }
}

/** True when tour start coords fall inside the requested radius or distance band. */
export function isTourWithinOrigin(tour, originOpts) {
  if (!originOpts || !Number.isFinite(originOpts.originLat) || !Number.isFinite(originOpts.originLng)) {
    return true;
  }
  const lat = Number(tour?.start_latitude);
  const lng = Number(tour?.start_longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  const d = haversineMiles(originOpts.originLat, originOpts.originLng, lat, lng);
  if (Number.isFinite(originOpts.radiusMiles)) {
    return d <= originOpts.radiusMiles + 0.5; // small tolerance for geocode noise
  }
  const min = Number.isFinite(originOpts.minMiles) ? originOpts.minMiles : 0;
  const max = Number.isFinite(originOpts.maxMiles) ? originOpts.maxMiles : Infinity;
  return d >= Math.max(0, min - 0.5) && d <= max + 0.5;
}

/**
 * Fetch existing tours eligible for the origin (radius or distance band),
 * sorted by distance ascending. Does NOT fall back to global recency.
 */
export async function getEligibleExistingTours(originOpts, limit = 50) {
  if (!originOpts || !Number.isFinite(originOpts.originLat) || !Number.isFinite(originOpts.originLng)) {
    return [];
  }
  try {
    const all = await base44.entities.Tour.list('-created_date', 500);
    const withDist = [];
    for (const t of all) {
      if (!Number.isFinite(t.start_latitude) || !Number.isFinite(t.start_longitude)) continue;
      const distance = haversineMiles(
        originOpts.originLat,
        originOpts.originLng,
        t.start_latitude,
        t.start_longitude
      );
      const probe = { ...t, start_latitude: t.start_latitude, start_longitude: t.start_longitude };
      if (!isTourWithinOrigin(probe, originOpts)) continue;
      withDist.push({ ...t, distance });
    }
    withDist.sort((a, b) => a.distance - b.distance);
    return withDist.slice(0, limit);
  } catch (e) {
    return [];
  }
}

function dedupeToursById(tours) {
  const seen = new Set();
  const out = [];
  for (const t of tours || []) {
    if (!t?.id || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

/**
 * Try to create a NEW non-redundant tour near the given location.
 *
 * Flow:
 *   1. Try up to 2 Area tours, avoiding cities that already have tours nearby.
 *   2. If all Area attempts are redundant, try 1 Cold Spot tour.
 *   3. If that also fails, return existing eligible tours for the UI to suggest.
 *
 * @param {string} locationContext — e.g. "within a 30-mile radius of ..."
 * @param {NearbyOriginOpts} [originOpts] - origin lat/lng + radius or min/max band
 * @returns {Promise<{status: 'created', tour: object, existingTours: array} | {status: 'none', existingTours: array}>}
 */
export async function generateNewNearbyTour(locationContext, originOpts = null) {
  const avoidLocations = await getExistingTourLocations(originOpts);
  const eligibleExisting = await getEligibleExistingTours(originOpts);

  // Phase 1: Area tours
  for (let i = 0; i < AREA_MAX_ATTEMPTS; i++) {
    const tourData = await attemptGeneration(locationContext, 'area', avoidLocations);
    if (!tourData) continue;
    // Reject generations whose coordinates fall outside the requested radius/band.
    if (originOpts && !isTourWithinOrigin(tourData, originOpts)) {
      if (tourData.city && tourData.state) {
        avoidLocations.push(`${tourData.city.trim()}, ${tourData.state.trim()}`);
      }
      continue;
    }
    const existing = await findExistingTour(tourData.title, tourData.state, 'area', undefined, tourData.city);
    if (!existing) {
      const saved = await base44.entities.Tour.create({
        ...tourData,
        tour_category: 'area',
        tour_type: normalizeAreaTourType('area', tourData.tour_type),
      });
      return {
        status: 'created',
        tour: saved,
        existingTours: dedupeToursById(eligibleExisting),
      };
    }
    // Redundant — add to avoid list and retry with a different area
    if (tourData.city && tourData.state) {
      avoidLocations.push(`${tourData.city.trim()}, ${tourData.state.trim()}`);
    }
  }

  // Phase 2: Cold Spot fallback
  for (let i = 0; i < COLD_SPOT_MAX_ATTEMPTS; i++) {
    const tourData = await attemptGeneration(locationContext, 'cold_spot', avoidLocations);
    if (!tourData) continue;
    if (originOpts && !isTourWithinOrigin(tourData, originOpts)) {
      if (tourData.city && tourData.state) {
        avoidLocations.push(`${tourData.city.trim()}, ${tourData.state.trim()}`);
      }
      continue;
    }
    const existing = await findExistingTour(tourData.title, tourData.state, 'cold_spot', undefined, tourData.city);
    if (!existing) {
      const saved = await base44.entities.Tour.create({ ...tourData, tour_category: 'cold_spot' });
      return {
        status: 'created',
        tour: saved,
        existingTours: dedupeToursById(eligibleExisting),
      };
    }
    if (tourData.city && tourData.state) {
      avoidLocations.push(`${tourData.city.trim()}, ${tourData.state.trim()}`);
    }
  }

  // Phase 3: No new tour possible — return eligible existing tours only
  // (radius/band filtered). Never fall back to global recency / first-item-only.
  return {
    status: 'none',
    existingTours: dedupeToursById(eligibleExisting),
  };
}