// The voice Enhanced narration asks the server for, in two groups served by two
// engines (see base44/shared/narrationVoices.js — the ids must match on both
// sides). The key is versioned so everyone starts on the new default.
const KEY = 'ages_enhanced_voice_v2';

export const VOICE_GROUPS = [
  {
    id: 'ghost',
    label: 'Ghost Voices',
    hint: 'Darker, slower delivery',
    voices: [
      { id: 'ballad', label: 'Ballad', tone: 'Theatrical and dramatic' },
      { id: 'onyx', label: 'Onyx', tone: 'Deep and grave' },
      { id: 'ash', label: 'Ash', tone: 'Gravelly and rough' },
      { id: 'echo', label: 'Echo', tone: 'Low and hollow' },
      { id: 'fable', label: 'Fable', tone: 'British storyteller' },
      { id: 'verse', label: 'Verse', tone: 'Quiet and tense' },
    ],
  },
  {
    id: 'classic',
    label: 'Classic',
    hint: 'The original narration voices',
    voices: [
      { id: 'storm', label: 'Storm', tone: 'Formal and authoritative' },
      { id: 'river', label: 'River', tone: 'Calm and neutral' },
      { id: 'honey', label: 'Honey', tone: 'Warm and soft' },
      { id: 'sunny', label: 'Sunny', tone: 'Bright and upbeat' },
      { id: 'spark', label: 'Spark', tone: 'Energetic and quick' },
    ],
  },
];

export const ENHANCED_VOICES = VOICE_GROUPS.flatMap((group) => group.voices);

export const DEFAULT_ENHANCED_VOICE = 'ballad';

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

// The service's five voices all speak in a bright, even tone, which is wrong
// for a ghost tour. Delivery shapes the audio the app plays back — slower and
// pitched down — so the same voice reads as a house voice instead of an
// announcer. Nothing is re-downloaded for a delivery change: it applies to
// live narration and to already-downloaded tours alike.
const DELIVERY_KEY = 'ages_enhanced_delivery';

export const DELIVERY_PRESETS = [
  { id: 'natural', label: 'Natural', tone: 'Exactly as the service speaks it', rate: 1, pitch: 0 },
  { id: 'haunting', label: 'Haunting', tone: 'Slower, deeper house voice', rate: 0.9, pitch: -220 },
  { id: 'grave', label: 'Grave', tone: 'Slowest and heaviest', rate: 0.8, pitch: -400 },
];

export const DEFAULT_DELIVERY = 'natural';

export function getDelivery() {
  try {
    const saved = localStorage.getItem(DELIVERY_KEY);
    const found = DELIVERY_PRESETS.find((d) => d.id === saved);
    if (found) return found;
  } catch {}
  return DELIVERY_PRESETS.find((d) => d.id === DEFAULT_DELIVERY);
}

export function setDelivery(id) {
  if (!DELIVERY_PRESETS.some((d) => d.id === id)) return;
  try { localStorage.setItem(DELIVERY_KEY, id); } catch {}
}

// Web Audio source node: detune shifts pitch independently of speed, so the
// voice deepens without the words dragging.
export function applyDeliveryToNode(node, { creepy = false } = {}) {
  const d = getDelivery();
  node.playbackRate.value = d.rate * (creepy ? 0.8 : 1);
  try { node.detune.value = d.pitch; } catch {}
}

// <audio> element: no detune there, so the depth is folded into the rate and
// pitch preservation is turned off, which lowers the voice as it slows.
export function applyDeliveryToAudio(audio, { creepy = false } = {}) {
  const d = getDelivery();
  audio.playbackRate = d.rate * Math.pow(2, d.pitch / 1200) * (creepy ? 0.8 : 1);
  try { audio.preservesPitch = false; audio.webkitPreservesPitch = false; } catch {}
}