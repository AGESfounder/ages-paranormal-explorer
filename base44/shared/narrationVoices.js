// Enhanced narration voices, served by the speech gateway.
//
// The basic speech integration only offers five bright voices. These presets
// map to a model with a deep voice range plus delivery instructions, so a
// narration reads like a house voice rather than an announcer. Ids are shared
// with the client picker (src/lib/enhancedVoice.js) — keep the two lists in
// step.
export const NARRATION_VOICES = {
  onyx: {
    model: 'gpt_4o_mini_tts',
    voice: 'onyx',
    instructions: 'Speak as a grave, low-voiced storyteller inside a haunted house: slow, deliberate and ominous, with long pauses between sentences. Never cheerful.',
  },
  ash: {
    model: 'gpt_4o_mini_tts',
    voice: 'ash',
    instructions: 'Speak with a rough, weathered, gravelly tone, as if whispering a secret you should not tell. Slow and heavy, never cheerful.',
  },
  echo: {
    model: 'gpt_4o_mini_tts',
    voice: 'echo',
    instructions: 'Speak low and hollow, as though the words are echoing down an empty hallway. Measured and unsettling, never cheerful.',
  },
  fable: {
    model: 'gpt_4o_mini_tts',
    voice: 'fable',
    instructions: 'Speak as a British storyteller recounting an old, dark history: unhurried, theatrical and ominous, never cheerful.',
  },
  ballad: {
    model: 'gpt_4o_mini_tts',
    voice: 'ballad',
    instructions: 'Speak with a dramatic, theatrical delivery, savouring the dread in each sentence. Slow and foreboding, never cheerful.',
  },
  verse: {
    model: 'gpt_4o_mini_tts',
    voice: 'verse',
    instructions: 'Speak in an expressive, deliberate narration, quiet and tense, as if the room might hear you. Never cheerful.',
  },
};

export const NARRATION_VOICE_IDS = Object.keys(NARRATION_VOICES);

export const DEFAULT_NARRATION_VOICE = 'onyx';