// Enhanced narration voices, in two groups.
//
// Classic — the five voices the basic speech integration offers.
// Ghost   — the gateway's deeper voices with delivery instructions written for
//           a ghost tour.
//
// Ids are shared with the client picker (src/lib/enhancedVoice.js): keep the
// two lists in step. `engine` decides which service speaks the request.
export const NARRATION_VOICES = {
  storm: { engine: 'classic', voice: 'storm' },
  river: { engine: 'classic', voice: 'river' },
  honey: { engine: 'classic', voice: 'honey' },
  sunny: { engine: 'classic', voice: 'sunny' },
  spark: { engine: 'classic', voice: 'spark' },

  ballad: {
    engine: 'gateway',
    model: 'gpt_4o_mini_tts',
    voice: 'ballad',
    instructions: 'Speak with a dramatic, theatrical delivery, savouring the dread in each sentence. Slow and foreboding, never cheerful.',
  },
  onyx: {
    engine: 'gateway',
    model: 'gpt_4o_mini_tts',
    voice: 'onyx',
    instructions: 'Speak as a grave, low-voiced storyteller inside a haunted house: slow, deliberate and ominous, with long pauses between sentences. Never cheerful.',
  },
  ash: {
    engine: 'gateway',
    model: 'gpt_4o_mini_tts',
    voice: 'ash',
    instructions: 'Speak with a rough, weathered, gravelly tone, as if whispering a secret you should not tell. Slow and heavy, never cheerful.',
  },
  echo: {
    engine: 'gateway',
    model: 'gpt_4o_mini_tts',
    voice: 'echo',
    instructions: 'Speak low and hollow, as though the words are echoing down an empty hallway. Measured and unsettling, never cheerful.',
  },
  fable: {
    engine: 'gateway',
    model: 'gpt_4o_mini_tts',
    voice: 'fable',
    instructions: 'Speak as a British storyteller recounting an old, dark history: unhurried, theatrical and ominous, never cheerful.',
  },
  verse: {
    engine: 'gateway',
    model: 'gpt_4o_mini_tts',
    voice: 'verse',
    instructions: 'Speak in an expressive, deliberate narration, quiet and tense, as if the room might hear you. Never cheerful.',
  },
};

export const NARRATION_VOICE_IDS = Object.keys(NARRATION_VOICES);

export const DEFAULT_NARRATION_VOICE = 'ballad';

export function narrationEngine(id) {
  return (NARRATION_VOICES[id] || NARRATION_VOICES[DEFAULT_NARRATION_VOICE]).engine;
}