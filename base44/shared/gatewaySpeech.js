import { NARRATION_VOICES, DEFAULT_NARRATION_VOICE } from './narrationVoices.js';

// The gateway model takes 4,096 characters per request, so longer narration is
// spoken in sentence-boundary chunks and the MP3 frames are joined into one
// file. Nothing else about the paid narration flow changes: the caller still
// receives { url } and the energy charge is still computed from the text.
const MAX_CHARS = 4000;

function chunkText(text) {
  if (text.length <= MAX_CHARS) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > MAX_CHARS) {
    let cut = rest.lastIndexOf('. ', MAX_CHARS);
    if (cut < MAX_CHARS / 2) cut = rest.lastIndexOf(' ', MAX_CHARS);
    if (cut < MAX_CHARS / 2) cut = MAX_CHARS;
    chunks.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

// Drop a leading ID3 tag so joined MP3s stay one continuous frame stream.
function stripId3(bytes) {
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    return bytes.subarray(10 + size);
  }
  return bytes;
}

export async function synthesizeNarration(base44, input) {
  const preset = NARRATION_VOICES[input?.voice] || NARRATION_VOICES[DEFAULT_NARRATION_VOICE];
  const { baseURL, token, headers } = base44.asServiceRole.aiGateway.connection();
  const endpoint = `${baseURL.replace(/\/$/, '')}/audio/speech`;
  const chunks = chunkText(String(input?.text || ''));
  const parts = [];
  for (const [index, chunk] of chunks.entries()) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        model: preset.model,
        voice: preset.voice,
        instructions: preset.instructions,
        input: chunk,
        response_format: 'mp3',
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`speech_${response.status}:${detail.slice(0, 120)}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    parts.push(index === 0 ? bytes : stripId3(bytes));
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const audio = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    audio.set(part, offset);
    offset += part.length;
  }
  // Stored privately. The caller mints a short-lived signed link when it
  // answers, which is the playback path the app already uses on iOS for
  // evidence media; the durable pointer stays a file_uri, never a link that
  // expires inside a saved result.
  const file = new File([audio], 'narration.mp3', { type: 'audio/mpeg' });
  const { file_uri } = await base44.asServiceRole.integrations.Core.UploadPrivateFile({ file });
  return { file_uri };
}