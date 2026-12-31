import { applyDeliveryToNode, applyDeliveryToAudio } from '@/lib/enhancedVoice';
import { audioAcquire, audioRelease } from '@/lib/hauntedAudio';

// A real, non-empty WAV. The previous zero-length WAV could not unlock iOS
// media playback, and unlocking a disposable element never unlocks its replacement.
function silentWav() {
  const bytes = new Uint8Array(1644);
  const view = new DataView(bytes.buffer);
  const text = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 1636, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, 1600, true);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...bytes))}`;
}

export function createNarrationPlayer({ getContext, getRecordingDestination }) {
  let audio = null;
  let source = null;
  let gain = null;
  let controller = null;
  let cancel = null;
  let serial = 0;
  // The player's own hold on the ambience bus. The hook's hold covers
  // generation and the hand-over; this one covers the audio itself and is only
  // given up when it truly ends or is stopped — so the background music can
  // never come back underneath the voice.
  let playbackHold = null;
  const holdAmbience = () => { if (!playbackHold) playbackHold = audioAcquire('Narration playback'); };
  const releaseAmbience = () => { audioRelease(playbackHold); playbackHold = null; };

  function stop() {
    serial += 1;
    cancel?.(); cancel = null;
    controller?.abort(); controller = null;
    if (audio) { audio.onended = null; audio.onerror = null; audio.pause(); audio._agesSilentMedia = true; }
    if (source) { source.onended = null; try { source.stop(); } catch {} source = null; }
    gain?.disconnect(); gain = null;
    releaseAmbience();
  }

  // Must run in the original tap, BEFORE cache lookups, authorization or AI.
  function unlock() {
    try {
      const ctx = getContext();
      void ctx.resume().catch(() => {});
      const sample = ctx.createBufferSource();
      sample.buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
      sample.connect(ctx.destination);
      sample.onended = () => sample.disconnect();
      sample.start();
    } catch { /* HTML media remains available without Web Audio. */ }
    if (!audio) {
      audio = new Audio(silentWav());
      audio._agesSilentMedia = true; // useGhostVoice owns the narration hold.
      audio.preload = 'auto';
      audio.setAttribute('playsinline', '');
      const current = serial;
      const silentSource = audio.src;
      void audio.play().then(() => { if (current === serial && audio.src === silentSource) audio.pause(); }).catch(() => {});
    }
  }

  async function play(url, opts = {}, onStarted = () => {}) {
    stop();
    const current = serial;
    const active = () => current === serial;
    let webError;
    let startTime = 0;
    try {
      const ctx = getContext();
      controller = new AbortController();
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw Object.assign(new Error('Audio download failed.'), { name: `AudioHTTP${response.status}` });
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (!active()) return 'cancelled';
      if (ctx.state !== 'running') {
        let timer;
        try {
          await Promise.race([
            ctx.resume(),
            new Promise(resolve => { timer = setTimeout(resolve, 1200); }),
          ]);
        } finally { clearTimeout(timer); }
      }
      if (!active()) return 'cancelled';
      if (ctx.state !== 'running') throw Object.assign(new Error('Audio engine is suspended.'), { name: 'AudioContextSuspended' });
      source = ctx.createBufferSource();
      source.buffer = buffer;
      applyDeliveryToNode(source, opts);
      gain = ctx.createGain();
      gain.gain.value = Math.min(1, Math.max(0, opts.volume ?? 1));
      source.connect(gain); gain.connect(ctx.destination);
      const recording = getRecordingDestination?.();
      if (recording) gain.connect(recording);
      return await new Promise((resolve, reject) => {
        cancel = () => { releaseAmbience(); resolve('cancelled'); };
        source.onended = () => {
          // An early end signal must never bring the music back under the voice:
          // hold the ambience until the clip's real length has played out.
          const rate = source.playbackRate?.value || 1;
          const left = startTime + (buffer.duration || 0) / rate - ctx.currentTime;
          if (left > 0.25) setTimeout(releaseAmbience, left * 1000);
          else releaseAmbience();
          if (!active()) return;
          source = null; gain?.disconnect(); gain = null; cancel = null;
          resolve('ended');
        };
        try { holdAmbience(); startTime = ctx.currentTime; source.start(); onStarted(); } catch (error) { releaseAmbience(); reject(error); }
      });
    } catch (error) {
      if (!active()) return 'cancelled';
      webError = error;
      if (source) { source.onended = null; try { source.stop(); } catch {} source = null; }
      gain?.disconnect(); gain = null;
      releaseAmbience();
    }
    if (!active()) return 'cancelled';
    // Reuse the SAME element primed by the tap. No second generation or charge.
    if (!audio) unlock();
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      const finish = (result, error) => {
        if (settled) return;
        settled = true; clearTimeout(timer);
        if (active()) { audio.onended = null; audio.onerror = null; cancel = null; }
        releaseAmbience();
        audio._agesSilentMedia = true;
        if (error) {
          audio.pause();
          const detail = `${webError?.name || 'WebAudioUnavailable'} / ${error.name || 'MediaError'}${audio.error?.code ? ` ${audio.error.code}` : ''}`;
          reject(Object.assign(new Error(`Audio playback could not start (${detail}).`), { name: error.name || 'MediaError' }));
        } else resolve(result);
      };
      cancel = () => finish('cancelled');
      audio.onended = () => {
        // Same guard on the media element: never let an early end reading
        // bring the background music back before the voice has finished.
        const total = Number.isFinite(audio.duration) ? audio.duration : 0;
        const left = total ? total - (audio.currentTime || 0) : 0;
        if (left > 0.4) { setTimeout(() => finish('ended'), left * 1000); return; }
        finish('ended');
      };
      audio.onerror = () => finish(null, { name: 'MediaError' });
      audio.src = url;
      audio.volume = Math.min(1, Math.max(0, opts.volume ?? 1));
      applyDeliveryToAudio(audio, opts);
      // Carry the real narration as ordinary media again: the ambience player
      // watches playing media on its own, so it ducks for the voice exactly as
      // it did before the shared player existed.
      audio._agesSilentMedia = false;
      holdAmbience();
      timer = setTimeout(() => finish(null, { name: 'AudioLoadTimeout' }), 20000);
      audio.play().then(() => {
        if (!active() || settled) return;
        clearTimeout(timer); onStarted();
      }).catch(error => finish(null, error));
    });
  }

  return { unlock, play, stop };
}