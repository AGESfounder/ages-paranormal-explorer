// The voice Enhanced narration asks the server speech service for.
// These are the five voices the service offers; "storm" (formal, authoritative)
// is the app's long-standing narration voice, so anyone who never opens the
// picker hears exactly what they always have.
const KEY = 'ages_enhanced_voice';

export const ENHANCED_VOICES = [
  { id: 'storm', label: 'Storm', tone: 'Formal and authoritative' },
  { id: 'river', label: 'River', tone: 'Calm and neutral' },
  { id: 'honey', label: 'Honey', tone: 'Warm and soft' },
  { id: 'sunny', label: 'Sunny', tone: 'Bright and upbeat' },
  { id: 'spark', label: 'Spark', tone: 'Energetic and quick' },
];

export const DEFAULT_ENHANCED_VOICE = 'storm';

export function getEnhancedVoice() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && ENHANCED_VOICES.some((v) => v.id === saved)) return saved;
  } catch {}
  return DEFAULT_ENHANCED_VOICE;
}

export function setEnhancedVoice(id) {
  if (!ENHANCED_VOICES.some((v) => v.id === id)) return;
  try { localStorage.setItem(KEY, id); } catch {}
}