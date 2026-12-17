import { useState, useEffect } from 'react';
import { truncateText, getCachedCondensation, cacheCondensation, condenseTextsBatch } from '@/lib/narrationLength';
import { checkManifestationGate } from '@/hooks/useEnergyGate';
import { base44 } from '@/api/base44Client';
import { withAppleLedger } from '@/lib/appleLedger';
import { canGenerate } from '@/lib/access';

/**
 * Batch-condense multiple texts via LLM into cohesive, self-contained summaries.
 * - 'manifestation' mode returns full texts immediately (no cost).
 * - 'whisper'/'echo' checks localStorage cache first; uncached texts are sent
 *   to the LLM in a single call (1 manifestation energy per batch).
 * - Truncated text is shown immediately as a fallback while the LLM works,
 *   then swapped in when the polished version arrives.
 * - A plan that may not run AI (or is out of energy) gets the COMPLETE text
 *   instead: no request, no cached fragment, no upsell.
 *
 * @param {Object} textMap - { key: fullText }
 * @param {string} mode - 'whisper' | 'echo' | 'manifestation'
 * @returns {Object} { key: displayText }
 */
export function useCondensedTexts(textMap, mode) {
  // Always start from the complete write-ups. A cut fragment is only ever a
  // fallback for a plan that may actually generate a condensed rewrite, so a
  // reader is never shown text they cannot get in full.
  const [results, setResults] = useState(() => {
    const initial = {};
    for (const [key, text] of Object.entries(textMap || {})) {
      initial[key] = text || '';
    }
    return initial;
  });

  const serialized = JSON.stringify(textMap || {});

  useEffect(() => {
    const map = JSON.parse(serialized);
    const fullText = () => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v || '']));

    if (mode === 'manifestation') {
      setResults(fullText());
      return;
    }

    let cancelled = false;
    (async () => {
      // A condensed rewrite IS an AI generation, so only a tier that may run one
      // gets it. Everyone else reads the complete write-up: no request is made
      // (so no upsell is raised on open) and no cached fragment is reused.
      let mayGenerate = false;
      try {
        mayGenerate = canGenerate(await withAppleLedger(await base44.auth.me()));
      } catch {
        mayGenerate = false;
      }
      if (cancelled) return;
      if (!mayGenerate) { setResults(fullText()); return; }

      const gate = await checkManifestationGate();
      if (cancelled) return;
      if (!gate.allowed) { setResults(fullText()); return; }

      // Allowed: show cached or truncated text now, then the polished rewrite.
      const next = {};
      const uncached = {};
      for (const [key, text] of Object.entries(map)) {
        if (!text) { next[key] = ''; continue; }
        const cached = getCachedCondensation(text, mode);
        if (cached) { next[key] = cached; continue; }
        next[key] = truncateText(text, mode);
        uncached[key] = text;
      }
      setResults(next);
      if (Object.keys(uncached).length === 0) return;

      try {
        const condensed = await condenseTextsBatch(uncached, mode);
        if (cancelled) return;
        for (const [key, text] of Object.entries(uncached)) {
          if (condensed[key]) cacheCondensation(text, mode, condensed[key]);
        }
        setResults(prev => {
          const updated = { ...prev };
          for (const [key] of Object.entries(uncached)) {
            if (condensed[key]) updated[key] = condensed[key];
          }
          return updated;
        });
        // The condensation operation already settled its own energy on the server.
      } catch (e) {
        console.error('Batch condensation failed:', e);
      }
    })();

    return () => { cancelled = true; };
  }, [serialized, mode]);

  return results;
}