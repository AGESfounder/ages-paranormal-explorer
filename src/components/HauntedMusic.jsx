import { useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import {
  onAudioBusyChange,
  onMusicSettingsChange,
  getMusicSettings,
  setMusicSettings,
  isAudioBusy,
  reconcileAudioBusy,
  syncLiveMediaBusy,
  setHauntedPlaybackState,
} from '@/lib/hauntedAudio';

// Window-level singleton: survives HMR module re-evaluation so a stale player
// from a previous mount is paused first (module-level vars reset on HMR).
function getStaleAudio() { return window.__hauntedAudioEl || null; }
function getStaleUrl() { return window.__hauntedAudioUrl || null; }

function writeStr(view, offset, str) {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}

function buildHauntedWavUrl() {
  const sampleRate = 22050;
  const duration = 18; // seconds — drone frequencies are integer #cycles over
                      // this duration so the loop joins seamlessly.
  const total = sampleRate * duration;
  const numCh = 1;
  const bytesPerSample = 2;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = total * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  writeStr(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(view, 8, 'WAVE');
  writeStr(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bytesPerSample * 8, true);
  writeStr(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  // Dark tritone drone (A2 + D#2 — the "diabolus in musica") + sub-octave, with
  // a slow swell.
  const drone = [
    { f: 110, amp: 0.05 },   // 1980 cycles
    { f: 155, amp: 0.03 },   // 2790 cycles  (tritone above 110)
    { f: 220, amp: 0.02 },   // 3960 cycles  (octave for depth)
  ];
  const tremolo = 0.5; // Hz → 9 cycles over 18s

  // Haunting music-box phrase in A harmonic minor — slow, descending, with the
  // augmented-2nd (F–G#) colour, a tritone, and an unresolved ending.
  const melody = [
    { t: 0.4,  f: 220.00 },   // A3
    { t: 1.7,  f: 261.63 },   // C4
    { t: 3.0,  f: 329.63 },   // E4
    { t: 4.3,  f: 349.23 },   // F4
    { t: 5.6,  f: 329.63 },   // E4
    { t: 6.9,  f: 261.63 },   // C4
    { t: 8.2,  f: 220.00 },   // A3
    { t: 9.5,  f: 246.94 },   // B3   (minor 2nd)
    { t: 10.8, f: 220.00 },   // A3
    { t: 12.1, f: 349.23 },   // F4
    { t: 13.4, f: 311.13 },   // D#4  (tritone)
    { t: 14.7, f: 329.63 },   // E4
    { t: 16.0, f: 220.00 },   // A3   (ends open / unresolved)
  ];
  const bellAmp = 0.16;
  const harmAmp = 0.08;   // a fifth below — soft organ harmony
  const echoAmp = 0.07;   // octave below — depth
  const attack = 0.01;
  const bellDecay = 0.217;  // ~1.5s
  const harmDecay = 0.26;   // ~1.8s
  const echoDecay = 0.217;

  const env = (dt, decay) => {
    if (dt < 0) return 0;
    if (dt < attack) return dt / attack;
    return Math.exp(-(dt - attack) / decay);
  };

  let off = 44;
  for (let i = 0; i < total; i++) {
    const t = i / sampleRate;
    let s = 0;
    const tr = 0.8 + 0.2 * Math.sin(2 * Math.PI * tremolo * t);
    for (const d of drone) s += d.amp * Math.sin(2 * Math.PI * d.f * t) * tr;
    for (const n of melody) {
      const dt = t - n.t;
      if (dt < 0 || dt > 2.2) continue;
      // Music-box bell: fundamental + 4 harmonics + a detuned partial for wobble.
      const e = env(dt, bellDecay);
      if (e > 0.0005) {
        const ph = 2 * Math.PI * n.f * t;
        s += bellAmp * e * (
          Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph) +
          0.15 * Math.sin(4 * ph) + 0.1 * Math.sin(5 * ph) +
          0.4 * Math.sin(2 * Math.PI * n.f * 1.004 * t)
        );
      }
      // Soft harmony a fifth below (open, medieval/haunting).
      const eh = env(dt, harmDecay);
      if (eh > 0.0005) s += harmAmp * eh * Math.sin(2 * Math.PI * (n.f / 1.498) * t);
      // Octave echo for depth.
      const e2 = env(dt, echoDecay);
      if (e2 > 0.0005) s += echoAmp * e2 * Math.sin(2 * Math.PI * (n.f / 2) * t);
    }
    const v = Math.max(-1, Math.min(1, s));
    view.setInt16(off, v * 32767, true);
    off += 2;
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

export default function HauntedMusic() {
  const audioRef = useRef(null);

  useEffect(() => {
    // Pause + discard any stale player left over from a previous mount/HMR.
    const staleAudio = getStaleAudio();
    if (staleAudio) { try { staleAudio.pause(); } catch {} }
    const staleUrl = getStaleUrl();
    if (staleUrl) { try { URL.revokeObjectURL(staleUrl); } catch {} }
    window.__hauntedAudioEl = null;
    window.__hauntedAudioUrl = null;

    // Seed the live store from persisted user settings.
    base44.auth.me().then((u) => {
      try {
        const s = typeof u?.settings === 'string' ? JSON.parse(u.settings) : u?.settings;
        if (s && typeof s === 'object') {
          setMusicSettings({
            enabled: s.backgroundMusic !== undefined ? s.backgroundMusic : true,
            volume: s.musicVolume !== undefined ? s.musicVolume : 50,
            hauntedEnabled: s.hauntedMusic !== undefined ? s.hauntedMusic : true,
            hauntedVolume: s.hauntedMusicVolume !== undefined ? s.hauntedMusicVolume : 50,
          });
        }
      } catch {}
    }).catch(() => {});

    const wavUrl = buildHauntedWavUrl();
    window.__hauntedAudioUrl = wavUrl;
    let audio = new Audio(wavUrl);
    audio._hauntedMusic = true; // don't let the busy-bus listeners acquire against itself
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0; // silent until the gain node takes over
    window.__hauntedAudioEl = audio;
    audioRef.current = audio;

    // Route through a Web Audio GainNode for reliable volume control — the
    // element's .volume property can be unreliable, but a gain node gives
    // precise, immediate control. Created lazily on the first user gesture
    // (browsers require a gesture to start an AudioContext).
    let audioCtx = null;
    let gainNode = null;
    let mediaSrc = null;
    const setupWebAudio = () => {
      if (audioCtx) return;
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        gainNode = audioCtx.createGain();
        const { hauntedEnabled, hauntedVolume } = getMusicSettings();
        const shouldPlay = hauntedEnabled && !isAudioBusy() && !document.hidden;
        gainNode.gain.value = shouldPlay ? hauntedVolume / 100 : 0;
        mediaSrc = audioCtx.createMediaElementSource(audio);
        mediaSrc.connect(gainNode);
        gainNode.connect(audioCtx.destination);
      } catch (e) {
        audioCtx = null; gainNode = null; mediaSrc = null;
      }
    };

    let recovery = null;
    let lastTime = 0;
    let lastProgress = Date.now();
    const rebuildPlayer = () => {
      audio.pause();
      mediaSrc?.disconnect();
      gainNode?.disconnect();
      audioCtx = null; gainNode = null; mediaSrc = null; recovery = null;
      audio = new Audio(wavUrl);
      audio._hauntedMusic = true;
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = 0;
      audioRef.current = audio;
      window.__hauntedAudioEl = audio;
      setupWebAudio();
      lastTime = 0; lastProgress = Date.now();
    };

    // Resume only when the microphone, narration and evidence playback are free.
    const applyVolume = () => {
      const { hauntedEnabled, hauntedVolume } = getMusicSettings();
      const shouldPlay = hauntedEnabled && !isAudioBusy() && !document.hidden;
      if (shouldPlay && audioCtx?.state === 'closed') rebuildPlayer();
      const a = audioRef.current;
      if (!a) return;
      if (shouldPlay && audioCtx && audioCtx.state !== 'running' && !recovery) {
        setHauntedPlaybackState({ status: 'resuming', error: null });
        recovery = audioCtx.resume().then(() => {
          if (audioCtx?.state !== 'running') setHauntedPlaybackState({ status: 'interrupted', error: 'The audio engine has not resumed yet.' });
        }).catch((error) => setHauntedPlaybackState({ status: 'blocked', error: error.message || 'Tap once to restore music.' })).finally(() => { recovery = null; });
      }
      const vol = shouldPlay ? hauntedVolume / 100 : 0;
      if (gainNode) {
        // While ducked, silence the element itself too: a gain node whose audio
        // context has been closed no longer mutes anything, and the ambience
        // would come back at full level underneath narration.
        a.volume = shouldPlay ? 1 : 0; // the gain node sets the level while playing
        gainNode.gain.value = vol;
      } else {
        a.volume = vol * 0.9; // fallback before Web Audio is set up
      }
      if (shouldPlay && a.paused) {
        lastProgress = Date.now();
        a.play()
          .then(() => setHauntedPlaybackState({ status: !audioCtx || audioCtx.state === 'running' ? 'playing' : 'interrupted', error: null }))
          .catch((err) => {
            setHauntedPlaybackState({
              status: 'blocked',
              error: err?.message || 'Playback blocked until a user gesture or app foreground.',
            });
          });
      } else if (!shouldPlay && !a.paused) {
        a.pause();
        setHauntedPlaybackState({ status: hauntedEnabled ? 'ducked' : 'paused', error: null });
      } else if (shouldPlay && !a.paused && (!audioCtx || audioCtx.state === 'running')) {
        const now = Date.now();
        if (a.currentTime !== lastTime) { lastTime = a.currentTime; lastProgress = now; }
        if (now - lastProgress > 3000) {
          a.pause();
          lastProgress = now;
          setHauntedPlaybackState({ status: 'resuming', error: 'Music playback stalled; restarting it.' });
        } else setHauntedPlaybackState({ status: 'playing', error: null });
      } else if (!shouldPlay) {
        lastProgress = Date.now();
      }
    };

    // Browsers require a user gesture to start audio. This runs on the first tap
    // (and on any later tap while the player is stopped, so a blocked start can
    // still be recovered) — but it is deliberately NOT an unconditional play():
    // restarting the player on every tap brought the ambience back underneath a
    // recording that was playing back, and competed with it.
    let unlocked = false;
    const unlock = () => {
      let a = audioRef.current;
      if (!a) return;
      if (isAudioBusy() || document.hidden) return;
      if (audioCtx?.state === 'closed') { rebuildPlayer(); a = audioRef.current; }
      setupWebAudio();
      if (audioCtx && audioCtx.state !== 'running') {
        audioCtx.resume()
          .then(() => setHauntedPlaybackState({ status: 'ready', error: null }))
          .catch((err) => setHauntedPlaybackState({ status: 'error', error: err?.message || 'AudioContext resume failed' }));
      }
      // Once the gesture has been used, a tap only recovers a stopped player, and
      // never while something else is being played or recorded.
      if (unlocked && (isAudioBusy() || !a.paused)) return;
      // The first play still happens inside the gesture (autoplay policy), so
      // later automatic starts are allowed; applyVolume settles the level in the
      // same tick, leaving it silent whenever it should not be heard.
      a.play()
        .then(() => { unlocked = true; applyVolume(); })
        .catch((err) => {
          setHauntedPlaybackState({
            status: 'blocked',
            error: err?.message || 'Tap anywhere to enable haunted ambience.',
          });
        });
    };
    // Stop playback when the app is backgrounded / closed.
    const onVisibility = () => {
      if (document.hidden) audioRef.current?.pause();
      else applyVolume();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('touchstart', unlock);
    window.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onVisibility);

    // Native foreground resume via Capacitor App plugin when available.
    let removeAppListener = null;
    try {
      import('@capacitor/app').then(({ App }) => {
        App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            if (!isAudioBusy()) setupWebAudio();
            applyVolume();
          } else {
            audioRef.current?.pause();
            setHauntedPlaybackState({ status: 'paused', error: null });
          }
        }).then((handle) => {
          removeAppListener = () => { try { handle?.remove?.(); } catch {} };
        }).catch(() => {});
      }).catch(() => {});
    } catch {}

    setHauntedPlaybackState({ status: 'ready', error: null });

    const unsubBusy = onAudioBusyChange(applyVolume);
    const unsubMusic = onMusicSettingsChange(applyVolume);
    // Safety net: keep the player's volume in sync with the live settings even
    // if a settings-change event is missed — and clear any duck hold whose
    // owner has gone (a recorder that never fired stop, a clip removed while
    // playing), so the ambience always comes back on its own.
    const poll = setInterval(() => {
      // Re-derive the media holds from what is actually playing before deciding,
      // so a video that is playing keeps the music off even if its own events
      // were missed or misreported.
      syncLiveMediaBusy();
      reconcileAudioBusy();
      applyVolume();
    }, 400);

    return () => {
      unsubBusy && unsubBusy();
      unsubMusic && unsubMusic();
      clearInterval(poll);
      try { removeAppListener?.(); } catch {}
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onVisibility);
      if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
      if (mediaSrc) { try { mediaSrc.disconnect(); } catch {} }
      if (gainNode) { try { gainNode.disconnect(); } catch {} }
      if (audioCtx) { try { audioCtx.close(); } catch {} }
      if (window.__hauntedAudioEl === audio) window.__hauntedAudioEl = null;
      if (window.__hauntedAudioUrl) { try { URL.revokeObjectURL(window.__hauntedAudioUrl); } catch {} window.__hauntedAudioUrl = null; }
      setHauntedPlaybackState({ status: 'idle', error: null });
    };
  }, []);

  return null;
}