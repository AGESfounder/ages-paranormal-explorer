// Shared stop-enrichment logic. Extracted from StopDetail's ensureRichContent
// so the offline download can pre-enrich all stops before saving — otherwise
// offline users only see the 2-3 sentence skeleton summaries.
import { base44 } from '@/api/base44Client';
import { callJson } from '@/lib/llmJson';
import { stripConclusionOpeners, BRAND_RULE_STOP, CONCLUSION_PHRASE_RULE, STOP_CONTENT_VERSION, ADDRESS_RULE, needsPeopleLookup } from '@/lib/stopContent';
import { checkManifestationGate } from '@/hooks/useEnergyGate';
import { estimateStopTime, estimateTourDuration } from '@/lib/estimateTimes';
import { ENRICH_BATCH_SIZE, enrichStopBatch } from '@/lib/enrichBatch';
import { isStoryBuildBlocked } from '@/lib/storyBuildErrors';

const THIN_THRESHOLD = 600;

// Module-level guard: prevents duplicate regeneration when the user navigates
// away and back before the DB stamp (content_version) lands. The stamp is
// written at the START of the job, but the write is async — this closes the
// small race window where a second mount reads the old DB value and fires a
// second round that re-charges the user's manifestation energy.
const activeRegenerations = new Set();

// Second-pass LLM rewrite: takes generated content and removes general
// property history, keeping only what's specific to this stop. The LLM is
// much better at EDITING existing content to remove redundancy than at
// following negative constraints during generation — this is why the
// first-pass prompt's "don't repeat property history" rules fail but a
// focused rewrite succeeds.
//
// Only runs for single-site tours (landmark/ship/cold_spot) where all stops
// are rooms/areas within one property. Area/road_trip tours don't have this
// problem — each stop is a different property.
export async function rewriteForStopFocus(stop, generatedContent, tourContext) {
  const isSingleSite = tourContext.category === 'landmark' || tourContext.category === 'ship' || tourContext.category === 'cold_spot';
  if (!isSingleSite) return generatedContent;

  const intro = tourContext.introduction ? tourContext.introduction.slice(0, 1500) : '';
  const prompt = `You are editing content for a paranormal tour stop at "${tourContext.title}".

The content below was written for "${stop.name}" but contains general property history that belongs in the tour introduction, not this specific stop.

${intro ? `TOUR INTRODUCTION (already covers the property's general history — construction, founder, Civil War role, etc.):\n${intro}\n` : ''}

CURRENT HISTORICAL CONTENT:
${generatedContent.historical_info || ''}

CURRENT PARANORMAL CONTENT:
${generatedContent.paranormal_info || ''}

REWRITE INSTRUCTIONS — FOLLOW EXACTLY:
1. Remove ALL general property history — anything about the property's construction, founding, overall significance, or historical role that applies to the WHOLE property, not just this stop. That's in the tour introduction.
2. Keep ONLY content specific to "${stop.name}" — what this specific room/area was used for, what happened HERE, what paranormal activity occurs in THIS exact spot.
3. Start with a sentence about "${stop.name}" specifically, not about the property.
4. If most of the content is general property history with little stop-specific detail, keep whatever stop-specific details exist and expand on them to fill 3-4 paragraphs.
5. Do not add new historical facts — just remove the redundant property history and keep/expand the stop-specific content.
6. Remove any street addresses, street numbers, or specific address lines from the text. The stop's official address is displayed separately and may differ from addresses mentioned in the text. You may keep references to the general area, neighborhood, city, or region.

Return JSON: { "historical_info": "...", "paranormal_info": "..." }
Output ONLY valid JSON. No markdown fences.`;

  try {
    const result = await callJson(prompt, { useWeb: false });
    if (result && !isThinContent(result.historical_info) && !isThinContent(result.paranormal_info)) {
      return {
        historical_info: result.historical_info || generatedContent.historical_info,
        paranormal_info: result.paranormal_info || generatedContent.paranormal_info,
      };
    }
  } catch (e) {
    console.error('Rewrite for stop focus failed:', e);
  }
  return generatedContent; // Fall back to original if rewrite fails
}

export function isThinContent(s) {
  return !s || s.trim().length < THIN_THRESHOLD;
}

// Count stops that need enrichment (for credit display in the download dialog).
export function countThinStops(stops) {
  return (stops || []).filter(
    (s) =>
      s.stop_type !== 'parking' &&
      s.stop_type !== 'shuttle' &&
      (isThinContent(s.historical_info) ||
        isThinContent(s.paranormal_info) ||
        needsPeopleLookup(s))
  ).length;
}

// Manifestation energy the tour's thin stops will cost: one unit per batch of
// ENRICH_BATCH_SIZE stops, matching how runEnrichment charges. Stops that are
// already rich (or have no thin content and already have people) are free.
export function countEnrichmentEnergy(stops) {
  return Math.ceil(countThinStops(stops) / ENRICH_BATCH_SIZE);
}

// Enrich a single stop with full historical/paranormal detail and notable people.
// tourContext = { title, category, introduction, siblingStopNames } provides the
// surrounding tour so the LLM doesn't repeat general property history in every
// stop (the Cashtown Inn problem — each stop re-explained 1797, Peter Marck,
// Chambersburg Pike, etc.). When force=true, regenerates even if the content
// is already rich (used by regenerateTourContent for old tours).
// Returns { updates, generatedPeople }.
async function enrichStop(stop, tourContext = {}, options = {}) {
  const { force = false, isFirstStop = false } = options;
  const needsFull =
    force || isThinContent(stop.historical_info) || isThinContent(stop.paranormal_info);
  const updates = {};
  let generatedPeople = [];
  let peopleLookupSucceeded = false;

  if (needsFull) {
    const isSingleSite = tourContext.category === 'landmark' || tourContext.category === 'ship' || tourContext.category === 'cold_spot';
    // When force-regenerating (old content_version upgrade), do NOT pass the
    // old content as "Existing notes" — the LLM just copies the redundant
    // general-property history from it. Start fresh so the stop-focus rules
    // actually shape the output.
    const existingNotesText = force ? '' : `\nExisting notes: ${(stop.historical_info || '')} ${(stop.paranormal_info || '')}`;
    const tourIntroText = tourContext.introduction
      ? `\nTOUR INTRODUCTION (already covers the general property history — DO NOT repeat any of this information in this stop):\n${tourContext.introduction.slice(0, 1500)}\n`
      : '';
    const siblingText = tourContext.siblingStopNames && tourContext.siblingStopNames.length > 0
      ? `\nOTHER STOPS ON THIS TOUR (for context — this stop is one of several areas within the same location; focus on THIS stop, do not repeat their content):\n${tourContext.siblingStopNames.map(n => `- ${n}`).join('\n')}\n`
      : '';
    const stopFocusRule = isSingleSite
      ? `\nSTOP-FOCUS RULE — FOLLOW EXACTLY (CRITICAL — THE MOST IMPORTANT RULE IN THIS PROMPT):
This is a single-property tour where all stops are rooms, areas, or sections within ONE location ("${tourContext.title || ''}"). The general property history — construction date, founder's name, the building's overall significance, Civil War context, the property's timeline — was already covered in the tour introduction above. DO NOT repeat ANY of it here. Every paragraph must be about THIS specific stop, not the building as a whole.

FIRST SENTENCE RULE: Your very first sentence MUST be about THIS specific stop ("${stop.name}"), not the property. Do NOT begin with the property name, construction date, founder, or address.
BAD first sentences (NEVER WRITE THESE): "The [Property Name] was constructed in [year]...", "Originally built by [Founder]...", "The [Property], established in [year]...", "The [Property], located at [address], was originally...", "The [Property] stands as a testament to..."
GOOD first sentences: "This room served as...", "Within these walls...", "This area was used for...", "The [stop name] witnessed...", "This specific corridor held..."

Focus EXCLUSIVELY on what is unique to THIS specific stop — the specific room, area, or section named "${stop.name}". What happened HERE, in this room? Who occupied THIS specific space? What was THIS area used for? What paranormal activity occurs in THIS exact spot? If a sentence is about the property in general (not this specific room/area), DELETE it.

SELF-CHECK before returning: Re-read your historical_info. If any sentence could be moved to a different stop on this tour unchanged (because it's about the general property, not this specific room), DELETE that sentence and replace it with something specific to THIS stop. If any sentence starts with the property name or construction date, DELETE it and start with something about THIS stop.
`
      : '';
    const singleSiteHistRule = ' — events that occurred in this specific room/area/section, not the property as a whole. Who used THIS room? What was THIS area for? What specific events happened HERE';
    const multiSiteHistRule = " — construction dates and architecture, major historical events that occurred there, notable figures who lived/worked/visited/died there, scandals/murders/tragedies, and the area's significance over time";
    const histRule = isSingleSite ? singleSiteHistRule : multiSiteHistRule;
    const paraRuleSuffix = isSingleSite ? ' — all SPECIFIC TO THIS STOP, not the property in general' : '';
    const prompt = `Generate rich, detailed content for a single paranormal investigation stop.

Tour: ${tourContext.title || ''}
Stop name: ${stop.name}
Address: ${stop.address || ''}${existingNotesText}${tourIntroText}${siblingText}${stopFocusRule}
This is a stop on a paranormal tour — do NOT include any conclusion, wrap-up, or ending statements. The tour has a dedicated Conclusion field for all closing remarks.

Produce a JSON object with:
- historical_info: 3-4 DETAILED paragraphs covering the history SPECIFIC TO THIS STOP${histRule}. Include specific dates, full names, and documented events. Do not merely mention people — explain who they were, what happened to them, and why it matters. Every paragraph must be about THIS stop, not the property as a whole.
- paranormal_info: 3-4 DETAILED paragraphs covering specific ghost sightings (with dates and eyewitness names when known), EVP recordings and their content, apparition descriptions (clothing, behavior, exact location), shadow figures, cold spots, poltergeist activity, residual vs intelligent hauntings, and local folklore${paraRuleSuffix}. Include investigator testimonies and well-known paranormal events. Tell full ghost stories, not just names. Every paragraph must be about paranormal activity in THIS specific stop, not the property in general.
- people: array of { name, story }. Include EVERY notable person mentioned in historical_info or paranormal_info. "name" MUST appear verbatim (same spelling/casing) in the text so it can be highlighted. "story": 4-6 detailed sentences — who they were, their role, fate (how they died if relevant), and their paranormal connection (sightings, apparitions, EVPs, phenomena).
${BRAND_RULE_STOP}${CONCLUSION_PHRASE_RULE}${ADDRESS_RULE}
Use real history and paranormal lore for this location. Output ONLY a valid JSON object. No markdown fences, no commentary.`;
    let data = null;
    try { data = await callJson(prompt, { useWeb: true }); } catch (e) { if (isStoryBuildBlocked(e)) throw e; console.error('Enrich (web) failed:', e); }
    if (!data || isThinContent(data.historical_info) || isThinContent(data.paranormal_info)) {
      try { data = await callJson(prompt, { useWeb: false }); } catch (e) { if (isStoryBuildBlocked(e)) throw e; console.error('Enrich (no-web) failed:', e); }
    }
    if (data) {
      // Second-pass rewrite for single-site tours: remove general property
      // history and keep only stop-specific content. The LLM edits the
      // generated content — far more reliable than regex scrubbing.
      const rewritten = await rewriteForStopFocus(stop, data, tourContext);
      if (rewritten.historical_info && (force || isThinContent(stop.historical_info))) updates.historical_info = stripConclusionOpeners(rewritten.historical_info, false);
      if (rewritten.paranormal_info && (force || isThinContent(stop.paranormal_info))) updates.paranormal_info = stripConclusionOpeners(rewritten.paranormal_info, false);
      generatedPeople = (data.people || []).filter((p) => p.name && p.story);
      if (generatedPeople.length) updates.people = generatedPeople;
      // Recalculate investigation time based on actual content length
      if (updates.historical_info || updates.paranormal_info) {
        updates.estimated_investigation_time = estimateStopTime({ ...stop, ...updates });
      }
    }
  } else if (!stop.people || stop.people.length === 0) {
    // Content is rich but people haven't been extracted yet
    const prompt = `For the paranormal tour stop "${stop.name}", identify EVERY notable person mentioned in the historical and paranormal information. For each person, write a detailed account (4-6 sentences) of who they were, their role, what happened to them (including how they died if relevant), and their paranormal connection — the ghost stories, sightings, apparitions, EVPs, and phenomena associated with them. Only include people actually mentioned in the text. Each person's "name" MUST match exactly how they appear in the text so it can be highlighted.

Stop name: ${stop.name}
Historical information: ${stop.historical_info || ''}
Paranormal information: ${stop.paranormal_info || ''}

Return JSON with a "people" array, each item { name, story }. Output ONLY valid JSON. No markdown fences.`;
    let data = null;
    try { data = await callJson(prompt, { useWeb: false }); } catch (e) { if (isStoryBuildBlocked(e)) throw e; console.error('People extract failed:', e); }
    if (Array.isArray(data?.people)) {
      peopleLookupSucceeded = true;
      generatedPeople = data.people.filter((p) => p.name && p.story);
      if (generatedPeople.length) updates.people = generatedPeople;
    }
  }

  return { updates, generatedPeople, peopleLookupSucceeded };
}

// Turn a batch result into TourStop updates. Mirrors the post-processing the
// single-stop path applies: conclusion scrub on both text fields, people
// filter, and a fresh investigation-time estimate.
export function updatesFromContent(stop, content, mode, { force = false } = {}) {
  const updates = {};
  if (mode === 'full') {
    if (content.historical_info && (force || isThinContent(stop.historical_info))) updates.historical_info = stripConclusionOpeners(content.historical_info, false);
    if (content.paranormal_info && (force || isThinContent(stop.paranormal_info))) updates.paranormal_info = stripConclusionOpeners(content.paranormal_info, false);
  }
  if (content.people && content.people.length) updates.people = content.people;
  if (updates.historical_info || updates.paranormal_info) {
    updates.estimated_investigation_time = estimateStopTime({ ...stop, ...updates });
  }
  return updates;
}

// 'full' writes history + paranormal + people; 'people' only extracts the
// notable figures from content that is already rich.
function workMode(stop, force) {
  return force || isThinContent(stop.historical_info) || isThinContent(stop.paranormal_info) ? 'full' : 'people';
}

function needsEnrichment(stop) {
  return (
    isThinContent(stop.historical_info) ||
    isThinContent(stop.paranormal_info) ||
    needsPeopleLookup(stop)
  );
}

// Shared enrichment pass. Stops are grouped into batches of ENRICH_BATCH_SIZE
// so one LLM call can cover two of them, and the user is charged one
// manifestation energy per batch. A batch that fails the local cross-check is
// discarded and those stops run one at a time instead, so a bad batch costs
// extra calls but never bad content.
async function runEnrichment(tour, stops, { force }, onProgress) {
  const enrichedStops = [...stops];
  const tourStops = stops.filter(s => s.stop_type !== 'parking' && s.stop_type !== 'shuttle');
  const siblingNames = tourStops.map(s => s.name).filter(Boolean);
  const tourContext = { title: tour.title, category: tour.tour_category, introduction: tour.introduction };
  // Finish unwritten stories before spending energy on people-only lookups.
  const targets = stops.map((s, i) => ({ s, i }))
    .filter(({ s }) => s.stop_type !== 'parking' && s.stop_type !== 'shuttle' && (force || needsEnrichment(s)))
    .sort((a, b) => Number(workMode(b.s, force) === 'full') - Number(workMode(a.s, force) === 'full'))
    .map(({ i }) => i);
  const total = targets.length;
  let completed = 0;
  let energySpent = 0;
  let error = null;
  const failedStops = [];
  const report = (label, savedStop) => onProgress?.(completed, total, label, {
    stop: savedStop, failed: failedStops.length,
  });
  if (!total) return { enrichedStops, energySpent, completed, total, failedStops, error };
  report('Preparing unfinished stops');
  const gate = await checkManifestationGate();
  if (!gate.allowed) throw Object.assign(new Error(gate.message || 'Cannot build stop stories right now.'), { reason: gate.reason });

  work: for (let p = 0; p < targets.length; p += ENRICH_BATCH_SIZE) {
    const batchIndices = targets.slice(p, p + ENRICH_BATCH_SIZE);
    const batchStops = batchIndices.map(i => enrichedStops[i]);
    const modes = batchStops.map(s => workMode(s, force));
    const batchNames = batchStops.map(s => s.name);
    const batchable = batchStops.length === ENRICH_BATCH_SIZE && modes.every(m => m === modes[0]);
    report(batchNames.join(' · '));
    let batchResults = null;
    if (batchable) {
      try {
        batchResults = await enrichStopBatch(batchStops,
          { ...tourContext, siblingStopNames: siblingNames.filter(n => !batchNames.includes(n)) },
          { mode: modes[0], force });
      } catch (e) {
        if (isStoryBuildBlocked(e)) { error = e; break; }
        console.error('Batched enrichment failed:', e);
      }
    }
    let produced = false;
    for (let k = 0; k < batchStops.length; k++) {
      const s = batchStops[k];
      const i = batchIndices[k];
      report(s.name);
      try {
        const content = batchResults?.[k];
        let updates = content ? updatesFromContent(s, content, modes[k], { force }) : null;
        let peopleLookupSucceeded = Boolean(content);
        const stillThin = candidate => isThinContent(candidate.historical_info) || isThinContent(candidate.paranormal_info);
        if (!updates || (modes[k] === 'full' && stillThin({ ...s, ...updates }))) {
          const single = await enrichStop(s, { ...tourContext, siblingStopNames: siblingNames.filter(n => n !== s.name) }, { force });
          updates = single.updates;
          peopleLookupSucceeded = single.peopleLookupSucceeded;
        }
        if (modes[k] === 'full' && stillThin({ ...s, ...updates })) {
          throw new Error('A complete history and paranormal account was not returned. This stop still needs its story build.');
        }
        if (modes[k] === 'people' && !(updates.people?.length)) {
          if (!peopleLookupSucceeded) throw new Error('The notable-people lookup did not finish.');
          updates.people_lookup_attempts = (s.people_lookup_attempts || 0) + 1;
        }
        // Only an acknowledged save is progress. Failed saves leave the original
        // record in the result, so it cannot be stamped or displayed as finished.
        await base44.entities.TourStop.update(s.id, updates);
        enrichedStops[i] = { ...s, ...updates };
        completed++;
        produced = true;
        report(s.name, enrichedStops[i]);
      } catch (e) {
        failedStops.push({ id: s.id, name: s.name, message: e.message });
        report(s.name);
        if (isStoryBuildBlocked(e)) { error = e; break work; }
        console.error(`Story build failed for ${s.name}:`, e);
      }
    }
    if (produced) energySpent++; // Provider operations settle their own charges.
  }
  if (completed) {
    const newDuration = estimateTourDuration(enrichedStops, tour.tour_type);
    if (newDuration) {
      try { await base44.entities.Tour.update(tour.id, { estimated_duration: newDuration }); }
      catch (e) { console.error('Failed to update tour duration:', e); }
    }
  }
  return { enrichedStops, energySpent, completed, total, failedStops, error };
}

// Enrich all thin stops in a tour. Persists enriched content to the database
// and spends manifestation energy once per batch of ENRICH_BATCH_SIZE stops.
// Returns { enrichedStops, energySpent }.
// Calls onProgress(completed, total, stopName) as each stop is processed.
export async function enrichTourStops(tour, stops, onProgress) {
  return runEnrichment(tour, stops, { force: false }, onProgress);
}

// Force-regenerate ALL stop content for a tour using the current enrichment
// prompt. Used to upgrade old tours whose content_version is below
// STOP_CONTENT_VERSION — the "Cashtown Inn problem" where every stop repeated
// the general property history instead of focusing on the specific room/area.
//
// Checks the manifestation gate (paid/admin only) and spends manifestation
// energy per batch. Stamps the tour with the current content_version so it
// never regenerates again. Only touches text fields (historical_info,
// paranormal_info, people) — coordinates, addresses, and stop order are
// preserved. Calls onProgress(completed, total, stopName) as each stop is
// processed. Returns { enrichedStops, energySpent }.
export async function regenerateTourContent(tour, stops, onProgress) {
  if (activeRegenerations.has(tour.id)) {
    // Already running from a prior mount — return the stops unchanged so the
    // caller's .then() doesn't crash. The first run persists enriched stops
    // to the DB as it goes; a later visit picks them up.
    return { enrichedStops: stops, energySpent: 0 };
  }
  activeRegenerations.add(tour.id);
  try {
    // Stamp FIRST so a re-mount sees the current version and skips. This
    // prevents duplicate energy charges when the user navigates away and back
    // before all stops finish. The enrichment loop continues running in the
    // background after navigation; each stop is persisted to the DB
    // individually as it completes.
    try {
      await base44.entities.Tour.update(tour.id, { content_version: STOP_CONTENT_VERSION });
    } catch (e) {
      console.error('Failed to stamp content_version:', e);
    }
    const { enrichedStops, energySpent } = await runEnrichment(tour, stops, { force: true }, onProgress);
    return { enrichedStops, energySpent };
  } finally {
    activeRegenerations.delete(tour.id);
  }
}