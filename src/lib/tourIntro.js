import { base44 } from '@/api/base44Client';
import { callJson } from '@/lib/llmJson';
import { ADDRESS_RULE } from '@/lib/stopContent';

// The introduction sets up the whole route. It must never narrate one property
// to death, and it must never say where a location falls in the order: the
// route rules decide the order after the stops are built, so any "first" or
// "final" claim written at generation time ends up wrong.
export const INTRO_ORDER_RULE = `\nINTRODUCTION ORDER RULE — FOLLOW EXACTLY: Never state or imply where a location falls in the route. Do NOT write "first stop", "final stop", "last stop", "our tour begins at", "our tour ends at", "concludes at", "finishes at", "the climax", "we wrap up at", "starting point", or any other phrasing that makes a location the beginning or the end. The stop order is decided later by the route rules, so every such claim would be wrong.`;

export const INTRO_COVERAGE_RULE = `\nAREA INTRODUCTION RULE — FOLLOW EXACTLY: An area or road trip tour visits several distinct properties, so its introduction must introduce the ROUTE, not one property. Name most of the locations the tour visits — at least four — with one or two sentences each, grouped by neighborhood or by a shared theme, and explain what ties them together. Never spend more than two sentences on a single property, and never let the most famous location take over the opening.`;

export const introRules = (category) => (category === 'area' || category === 'road_trip'
  ? `${INTRO_COVERAGE_RULE}${INTRO_ORDER_RULE}`
  : INTRO_ORDER_RULE);

const ORDER_CLAIM = /\b(?:first|final|last|ending|closing|opening)\s+stops?\b|\btour\s+(?:begins|starts|ends|concludes|finishes)\b|\b(?:begins|starts|ends|concludes|finishes)\s+(?:at|with|here)\b|\bstarting point\b|\bwraps? up\b/i;

// Deterministic guard behind the prompt rule: a sentence that places a stop in
// the route is dropped from the introduction before it is saved.
export function stripOrderClaims(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !ORDER_CLAIM.test(sentence))
    .join(' ')
    .trim();
}

// Rebuilds an area tour's introduction from the stops it actually has. The
// shell introduction was written before any stop existed, so it could only
// guess what the route visits; this replaces it once the route is real.
export default async function rewriteAreaIntro(tour, stops) {
  const named = (stops || [])
    .filter((s) => s.stop_type !== 'parking' && s.stop_type !== 'shuttle')
    .map((s) => `- ${s.name}${s.paranormal_info ? `: ${String(s.paranormal_info).slice(0, 200)}` : ''}`);
  if (named.length < 3) return tour;

  const prompt = `Write the introduction for the area tour "${tour.title}" in ${tour.city}, ${tour.state}.
These are the locations the tour actually visits:
${named.join('\n')}

Write 3-4 paragraphs (minimum 900 characters) introducing the ROUTE: what these places share, the neighborhood and city history that connects them, and the night an investigator is signing up for (${tour.estimated_duration || 'a few hours'}, ${tour.total_distance || 'a few miles'}, ${tour.difficulty || 'easy'}).
Name most of the locations listed above with one or two sentences each, grouped by neighborhood or shared theme. Do not retell each stop's full history — the stops tell their own stories.
End with this sentence exactly: "AGES (Accessible Ghost Exploration Solutions) encourages explorers to conduct respectful paranormal investigations while preserving historic locations."
Return ONLY JSON {"introduction": "..."}.${introRules('area')}${ADDRESS_RULE}`;

  const result = await callJson(prompt, { useWeb: false });
  const introduction = stripOrderClaims(result?.introduction);
  if (introduction.length < 500) throw new Error('The rebuilt introduction came back too short.');
  await base44.entities.Tour.update(tour.id, { introduction });
  return { ...tour, introduction };
}