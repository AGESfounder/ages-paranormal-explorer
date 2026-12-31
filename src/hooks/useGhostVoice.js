import { useState, useCallback, useRef, useEffect } from 'react';
import { paidSpeech } from '@/lib/paidAi';
import { toast } from '@/components/ui/use-toast';
import { audioAcquire, audioRelease, getMusicSettings } from '@/lib/hauntedAudio';
import { isNativeToolSpeech, getToolVoices, speakToolText, stopToolSpeech } from '@/lib/toolSpeech';
import { synthesizeCue, isLoudCue } from '@/lib/toolCues';
import { markLoudCue } from '@/lib/sensorQuiet';
import { buildMicChain } from '@/lib/micRecordChain';
import { getEnhancedVoice } from '@/lib/enhancedVoice';

// A saved Device Voice Picker selection (localStorage
// 'ages_device_voice_uri') is addressed directly by its voiceURI: the
// toolSpeech adapter resolves that exact voice (native: its index into
// getSupportedVoices(); web: the SpeechSynthesisVoice object) and only falls
// back to its role voices — the first two English voices in device order —
// for "Auto-select" or when the saved voice is not present on this device.
// DeviceVoicePicker previews that same voiceURI, so the preview matches
// narration.

export default function useGhostVoice() {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const audioRef = useRef(null);
  const ctxRef = useRef(null);
  const chimeIntervalRef = useRef(null);
  const gainRef = useRef(null);
  const audioCtxRef = useRef(null);
  const srcRef = useRef(null);
  const recordDestRef = useRef(null);
  // Destination for the mic-only recording path (devices that cannot record a
  // canvas at all) — see boostMicStream.
  const micOnlyDestRef = useRef(null);
  const busyRef = useRef(false);
  // Invalidation counter for the native device-speech path: bumped by every
  // new speakDevice() call, by stop(), and on unmount. An async speakDevice
  // whose counter is stale when its voice lookup resolves must silently bail
  // (stop() or the newer speak owns state and the busy bus), so speech can
  // never START after the user already stopped or the page was left.
  const deviceSpeechGenRef = useRef(0);

  useEffect(() => {
    return () => {
      deviceSpeechGenRef.current += 1; // block a pending native speakDevice
      // Drop this hook's hold on the audio bus: narration still playing when
      // the page unmounts would otherwise keep the ambience ducked for the
      // rest of the app run.
      releaseNarration();
      stopEerieBackground();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (srcRef.current) { try { srcRef.current.stop(); } catch {} srcRef.current = null; }
      if (audioCtxRef.current) { try { audioCtxRef.current.close(); } catch {} audioCtxRef.current = null; }
    };
  }, []);

  const acquireNarration = () => { if (!busyRef.current) busyRef.current = audioAcquire('Narration'); };
  const releaseNarration = () => { audioRelease(busyRef.current); busyRef.current = null; };

  const playChime = (ctx, masterGain) => {
    try {
      // Pentatonic bell frequencies for haunting chimes
      const notes = [261.63, 293.66, 329.63, 392.00, 440.00, 523.25, 587.33, 659.25];
      const freq = notes[Math.floor(Math.random() * notes.length)];

      // Main chime tone
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      oscGain.gain.setValueAtTime(0, ctx.currentTime);
      oscGain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + 0.05);
      oscGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.5);
      osc.connect(oscGain);
      oscGain.connect(masterGain);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 1.5);

      // Subtle overtone for richness
      const osc2 = ctx.createOscillator();
      const osc2Gain = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.value = freq * 1.01; // slight detune
      osc2Gain.gain.setValueAtTime(0, ctx.currentTime);
      osc2Gain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.03);
      osc2Gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
      osc2.connect(osc2Gain);
      osc2Gain.connect(masterGain);
      osc2.start(ctx.currentTime);
      osc2.stop(ctx.currentTime + 1.2);
    } catch (e) {
      // ignore individual chime errors
    }
  };

  const startEerieBackground = () => {
    try {
      const { enabled, volume } = getMusicSettings();
      if (!enabled) return; // respect the Background Music toggle
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      ctxRef.current = ctx;
      const masterGain = ctx.createGain();
      masterGain.gain.value = (volume / 100) * 0.6;
      masterGain.connect(ctx.destination);
      gainRef.current = masterGain;

      // Play chimes at random intervals
      const scheduleChime = () => {
        playChime(ctx, masterGain);
        const delay = 1200 + Math.random() * 2500;
        chimeIntervalRef.current = setTimeout(scheduleChime, delay);
      };
      // First chime after a short delay
      chimeIntervalRef.current = setTimeout(scheduleChime, 300);
    } catch (e) {
      // AudioContext unavailable
    }
  };

  const stopEerieBackground = () => {
    if (chimeIntervalRef.current) {
      clearTimeout(chimeIntervalRef.current);
      chimeIntervalRef.current = null;
    }
    if (gainRef.current) {
      try { gainRef.current.disconnect(); } catch (e) {}
      gainRef.current = null;
    }
    if (ctxRef.current) {
      ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
    }
  };

  const numberToWords = (n) => {
    if (n === 0) return 'zero';
    const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
    const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
    const twoDigits = (num) => num < 20 ? ones[num] : tens[Math.floor(num / 10)] + (num % 10 > 0 ? '-' + ones[num % 10] : '');
    if (n < 100) return twoDigits(n);
    if (n < 1000) return ones[Math.floor(n / 100)] + ' hundred' + (n % 100 > 0 ? ' ' + twoDigits(n % 100) : '');
    if (n === 1000) return 'one thousand';
    // Years 1001-1999: read as "eighteen sixty-two" style
    if (n < 2000) {
      const firstTwo = Math.floor(n / 100);
      const lastTwo = n % 100;
      return lastTwo === 0 ? twoDigits(firstTwo) + ' hundred' : twoDigits(firstTwo) + ' ' + twoDigits(lastTwo);
    }
    if (n < 2100) {
      const r = n - 2000;
      return 'two thousand' + (r > 0 ? ' ' + twoDigits(r) : '');
    }
    if (n < 10000) {
      const thousands = Math.floor(n / 1000);
      const r = n % 1000;
      return twoDigits(thousands) + ' thousand' + (r > 0 ? ' ' + numberToWords(r) : '');
    }
    if (n < 1000000) {
      const thousands = Math.floor(n / 1000);
      const r = n % 1000;
      return numberToWords(thousands) + ' thousand' + (r > 0 ? ' ' + numberToWords(r) : '');
    }
    return String(n);
  };

  const sanitizeText = (text) => {
    let result = text.replace(/A\.G\.E\.S\.?/gi, 'Ages');
    // Strip web addresses so TTS doesn't spell them out character-by-character
    result = result.replace(/\bhttps?:\/\/[^\s]+/gi, '');
    result = result.replace(/\bwww\.[^\s]+/gi, '');
    result = result.replace(/\b[a-z0-9.-]+\.(?:com|org|net|edu|gov|io|co|us)\b(?:\/[^\s]*)?/gi, '');
    // Clean up leftover punctuation/spacing from removed URLs
    result = result.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();
    // Remove commas from comma-separated numbers (e.g., "1,500" → "1500")
    result = result.replace(/(\d{1,3}(?:,\d{3})+)/g, (m) => m.replace(/,/g, ''));
    // Convert standalone numbers to words so TTS pronounces them correctly
    // (e.g., "150" → "one hundred fifty", "1862" → "eighteen sixty-two").
    // Decimal parts (3.5) and numbers adjacent to letters (10pm, 5th) are
    // left as-is since TTS handles those fine.
    result = result.replace(/(?<!\d\.)\b\d+\b(?!\.\d)/g, (match) => {
      const n = parseInt(match, 10);
      if (isNaN(n)) return match;
      return numberToWords(n);
    });
    return result;
  };

  // Call within a user gesture (e.g. a button tap) to unlock Web Audio + HTML
  // audio playback so speech triggered later by non-gesture events (sensors)
  // can actually play on iOS.
  const unlock = useCallback(() => {
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
      }
      audioCtxRef.current.resume();
      const ctx = audioCtxRef.current;
      try { if (!recordDestRef.current) recordDestRef.current = ctx.createMediaStreamDestination(); } catch {}
      const buf = ctx.createBuffer(1, 1, 8000);
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.connect(ctx.destination);
      s.start();
    } catch {}
    try {
      const a = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=');
      a._hauntedMusic = true; // silent unlock buffer — don't pause the ambience
      a.volume = 0;
      a.play().then(() => a.pause()).catch(() => {});
    } catch {}
  }, []);

  const speak = useCallback(async (text, opts = {}) => {
    // Stop any current playback so a new word can be spoken immediately
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    stopEerieBackground();
    releaseNarration();
    setIsSpeaking(false);
    setIsGenerating(true);
    try {
      const result = await paidSpeech({
        text: sanitizeText(text),
        voice: opts.voice || getEnhancedVoice(),
      });

      startEerieBackground();

      // Prefer Web Audio (unlocked via unlock()) so non-gesture-triggered
      // speech plays on iOS. Fall back to HTMLAudio if unavailable/blocked.
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state === 'running') {
        try {
          const resp = await fetch(result.url);
          const ab = await resp.arrayBuffer();
          const audioBuf = await ctx.decodeAudioData(ab);
          if (srcRef.current) { try { srcRef.current.stop(); } catch {} }
          const sNode = ctx.createBufferSource();
          sNode.buffer = audioBuf;
          if (opts.creepy) sNode.playbackRate.value = 0.8;
          const gainNode = ctx.createGain();
          gainNode.gain.value = opts.volume || 1.0;
          sNode.connect(gainNode);
          gainNode.connect(ctx.destination);
          if (recordDestRef.current) gainNode.connect(recordDestRef.current);
          srcRef.current = sNode;
          setIsGenerating(false);
          setIsSpeaking(true);
          acquireNarration();
          sNode.onended = () => { setIsSpeaking(false); stopEerieBackground(); releaseNarration(); srcRef.current = null; };
          sNode.start();
          return;
        } catch {}
      }

      const audio = new Audio(result.url);
      audioRef.current = audio;
      audio.volume = Math.min(1, opts.volume || 1.0);
      // Creepy mode: slow + deepen the playback for a haunting delivery
      if (opts.creepy) {
        audio.playbackRate = 0.8;
      }
      setIsGenerating(false);
      setIsSpeaking(true);
      acquireNarration();

      audio.onended = () => {
        setIsSpeaking(false);
        stopEerieBackground();
        releaseNarration();
        audioRef.current = null;
      };
      audio.onerror = () => {
        setIsSpeaking(false);
        stopEerieBackground();
        releaseNarration();
        audioRef.current = null;
      };

      await audio.play();
    } catch (err) {
      toast({ title: 'Narration unavailable', description: err.message, variant: 'destructive' });
      setIsGenerating(false);
      setIsSpeaking(false);
      stopEerieBackground();
      releaseNarration();
    }
  }, [isSpeaking, isGenerating]);

  const stop = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    if (srcRef.current) { try { srcRef.current.stop(); } catch {} srcRef.current = null; }
    // Halt device-side speech (device-voice narration path): native goes
    // through the toolSpeech adapter — stopToolSpeech() also bumps its
    // generation so a pending native speak settles as 'cancelled' instead of
    // resuming a stopped session. The server path never uses either speech
    // engine, so this is a no-op there.
    deviceSpeechGenRef.current += 1;
    try {
      if (isNativeToolSpeech()) stopToolSpeech();
      else window.speechSynthesis?.cancel();
    } catch {}
    stopEerieBackground();
    releaseNarration();
    setIsSpeaking(false);
    setIsGenerating(false);
  }, []);

  // Play a pre-generated TTS audio URL via Web Audio. Defined before narrate
  // to avoid a temporal-dead-zone reference in narrate's dependency array.
  const playPreGenerated = useCallback(async (url, opts = {}) => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if (srcRef.current) { try { srcRef.current.stop(); } catch {} srcRef.current = null; }
    stopEerieBackground();
    releaseNarration();
    // Clear any stuck state from a previous speak() attempt so the UI
    // reflects the new playback and the toggle (press-to-stop) works.
    setIsSpeaking(false);
    setIsGenerating(false);
    try {
      const ctx = audioCtxRef.current;
      if (ctx) { try { await ctx.resume(); } catch {} }
      if (!ctx || ctx.state !== 'running') {
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.volume = Math.min(1, opts.volume || 1.0);
        if (opts.creepy) audio.playbackRate = 0.8;
        setIsSpeaking(true);
        return new Promise(resolve => {
          audio.onended = () => { setIsSpeaking(false); audioRef.current = null; resolve(); };
          audio.onerror = () => { setIsSpeaking(false); audioRef.current = null; resolve(); };
          audio.play().catch(() => { setIsSpeaking(false); resolve(); });
        });
      }
      const resp = await fetch(url);
      const ab = await resp.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(ab);
      const sNode = ctx.createBufferSource();
      sNode.buffer = audioBuf;
      if (opts.creepy) sNode.playbackRate.value = 0.8;
      const gainNode = ctx.createGain();
      gainNode.gain.value = opts.volume || 1.0;
      sNode.connect(gainNode);
      gainNode.connect(ctx.destination);
      if (recordDestRef.current) gainNode.connect(recordDestRef.current);
      srcRef.current = sNode;
      setIsSpeaking(true);
      acquireNarration();
      return new Promise(resolve => {
        sNode.onended = () => { setIsSpeaking(false); releaseNarration(); srcRef.current = null; resolve(); };
      });
    } catch (err) {
      setIsSpeaking(false);
      releaseNarration();
    }
  }, []);

  // Device-side TTS. Used only for the device-narration mode — no server
  // GenerateSpeech call, no credit cost. On Capacitor native platforms
  // (iOS/Android) speech goes through the shared toolSpeech adapter
  // (AVSpeechSynthesizer / android.speech.tts.TextToSpeech), because the
  // WebView's window.speechSynthesis is unreliable there (Android WebView
  // typically enumerates zero voices and speaks nothing). On web, browser
  // speechSynthesis is kept, preferring a male British-English voice and
  // falling back to any English voice.
  const speakDevice = useCallback((text, opts = {}) => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if (srcRef.current) { try { srcRef.current.stop(); } catch {} srcRef.current = null; }
    stopEerieBackground();
    // Acquire the busy bus FIRST so HauntedMusic ducks immediately, before
    // any voice selection or speech start. The old releaseNarration() here
    // briefly dropped busyCount to 0 — HauntedMusic saw "not busy" and called
    // audio.play(); the async play() promise then resolved AFTER the later
    // acquireNarration() had already run its duck, so the duck's pause()
    // missed (the element wasn't "playing" yet) and the music kept playing.
    acquireNarration();
    setIsSpeaking(false);
    setIsGenerating(true);
    // Read the DeviceVoicePicker's saved tuning (rate/pitch/volume/echo) and
    // selected voice. Same localStorage keys on web and native; falls back
    // to defaults when unset.
    let savedSettings = { rate: 0.92, pitch: 0.9, volume: 1.0, echo: false };
    try {
      const raw = localStorage.getItem('ages_device_voice_settings');
      if (raw) savedSettings = { ...savedSettings, ...JSON.parse(raw) };
    } catch {}
    const effectiveRate = opts.rate != null ? opts.rate : savedSettings.rate;
    const effectivePitch = opts.pitch != null ? opts.pitch : savedSettings.pitch;
    const effectiveVolume = Math.min(1, opts.volume != null ? opts.volume : savedSettings.volume);
    const echoEnabled = false; // Ghostly Echo removed from DeviceVoicePicker
    let savedVoiceURI = null;
    try { savedVoiceURI = localStorage.getItem('ages_device_voice_uri') || null; } catch {}

    // ── Native path (Capacitor iOS/Android): OS TTS via the toolSpeech
    // adapter. The native engines have no user-gesture window, so the async
    // voice lookup here is safe (unlike the web path below). The adapter's
    // generation guard + QUEUE_FLUSH replace the web path's synth.cancel():
    // a superseded or stopped speak settles as 'cancelled' and must not
    // release the busy bus (stop() / the newer speak owns that), which
    // mirrors the web path's 'canceled'/'interrupted' handling and keeps
    // stale completions from un-ducking the music.
    if (isNativeToolSpeech()) {
      const gen = ++deviceSpeechGenRef.current;
      (async () => {
        try {
          await getToolVoices(); // warm the voice list before resolving the saved voice
          if (gen !== deviceSpeechGenRef.current) return; // stopped/replaced
          setIsGenerating(false);
          setIsSpeaking(true);
          startEerieBackground(); // mirror the server path so chimes play under narration
          const result = await speakToolText(sanitizeText(text), {
            voiceURI: savedVoiceURI,
            rate: effectiveRate,
            pitch: effectivePitch,
            volume: effectiveVolume,
          });
          if (result === 'cancelled') return; // stale completion — see above
          setIsSpeaking(false);
          stopEerieBackground();
          releaseNarration();
        } catch {
          setIsGenerating(false);
          setIsSpeaking(false);
          stopEerieBackground();
          releaseNarration();
        }
      })();
      return;
    }

    // ── Web path: browser speechSynthesis (unchanged behavior).
    try {
      const synth = window.speechSynthesis;
      if (!synth) { setIsGenerating(false); releaseNarration(); return; }
      synth.cancel();
      // Synchronous voice selection — on iOS, awaiting voices (even a
      // resolved promise) pushes synth.speak() past the user-gesture
      // window and the first tap is silently dropped. getVoices() returns
      // synchronously on iOS, so we pick from the immediate list and call
      // speak() in the same tick as the tap.
      const voices = synth.getVoices() || [];
      // 1. User-selected voice from the test-tour voice picker (localStorage)
      const savedVoice = savedVoiceURI ? voices.find(v => v.voiceURI === savedVoiceURI) : null;
      // 2. Improved auto-selection (1a): score by quality (Enhanced/Premium),
      //    then language (en-GB > any en), then gender (male preferred).
      const voiceScore = (v) => {
        const name = (v.name || '').toLowerCase();
        const lang = (v.lang || '').toLowerCase();
        let s = 0;
        if (/enhanced|premium|neural|natural/.test(name)) s += 100;
        if (/en[-_]gb/.test(lang)) s += 50;
        else if (/^en/.test(lang)) s += 30;
        if (/male|daniel|arthur|george|oliver|david|mark|james|fred/.test(name)) s += 20;
        return s;
      };
      const voice = savedVoice || [...voices].sort((a, b) => voiceScore(b) - voiceScore(a))[0] || voices[0];
      const u = new SpeechSynthesisUtterance(sanitizeText(text));
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.rate = effectiveRate;
      u.pitch = effectivePitch;
      u.volume = effectiveVolume;
      setIsGenerating(false);
      setIsSpeaking(true);
      // acquireNarration() already called at the top of speakDevice.
      // Track whether speech actually started — Chrome desktop can fire onend
      // prematurely (before onstart) due to the cancel()→speak() race, which
      // would release the busy bus and un-duck the music before narration
      // begins. Only release when speech genuinely started and ended.
      let started = false;
      // echoDone gates the busy-bus release: when echo is on, the main
      // utterance's onend does NOT release — the echo's onend does. If echo
      // is off, echoDone starts true so the main onend releases directly.
      let echoDone = !echoEnabled;
      u.onstart = () => {
        started = true;
        // Ghostly echo: queue a quieter, lower-pitch trailing voice shortly
        // after the main narration starts. Creates a haunting layered effect.
        if (echoEnabled) {
          setTimeout(() => {
            try {
              const echo = new SpeechSynthesisUtterance(sanitizeText(text));
              if (voice) { echo.voice = voice; echo.lang = voice.lang; }
              echo.rate = effectiveRate * 0.8;
              echo.pitch = effectivePitch * 0.6;
              echo.volume = effectiveVolume * 0.35;
              echo.onend = () => {
                echoDone = true;
                setIsSpeaking(false); stopEerieBackground(); releaseNarration();
              };
              echo.onerror = (e) => {
                const code = e?.error || '';
                if (code === 'canceled' || code === 'interrupted') return;
                echoDone = true;
                setIsSpeaking(false); stopEerieBackground(); releaseNarration();
              };
              synth.speak(echo);
            } catch {
              echoDone = true;
              setIsSpeaking(false); stopEerieBackground(); releaseNarration();
            }
          }, 400);
        }
      };
      u.onend = () => {
        // If !started (premature onend), keep the busy bus acquired so the
        // music stays ducked — stop() will release it when the user taps Stop.
        if (!started) return;
        if (echoDone) {
          setIsSpeaking(false); stopEerieBackground(); releaseNarration();
        }
        // If echo is pending (echoDone = false), the echo's onend/onerror
        // will release. If the echo never fires (browser bug), the user can
        // tap Stop to release manually.
      };
      u.onerror = (e) => {
        // 'canceled'/'interrupted' fire from synth.cancel() or a new utterance
        // — stop() or the next speakDevice handles the release. Don't un-duck
        // the music on these benign errors.
        const code = e?.error || '';
        if (code === 'canceled' || code === 'interrupted') return;
        echoDone = true;
        setIsSpeaking(false); stopEerieBackground(); releaseNarration();
      };
      startEerieBackground(); // mirror the server path so chimes play under narration
      synth.speak(u);
    } catch (e) {
      setIsGenerating(false);
      setIsSpeaking(false);
      stopEerieBackground();
      releaseNarration();
    }
  }, []);

  const narrate = useCallback((text, opts = {}) => {
    // Device-voice test path: bypass server GenerateSpeech entirely.
    if (opts?.useDeviceVoice) {
      if (isSpeaking || isGenerating) { stop(); return; }
      speakDevice(text, opts);
      return;
    }
    // Pre-generated (offline) audio takes priority — playPreGenerated
    // handles stopping any current playback internally. The isSpeaking
    // check still allows the toggle (press again to stop) once the
    // playing state is tracked (set in playPreGenerated).
    if (opts?.preGenerated) {
      if (isSpeaking) {
        stop();
      } else {
        playPreGenerated(text, opts);
      }
    } else if (isSpeaking || isGenerating) {
      stop();
    } else {
      speak(text, opts);
    }
  }, [isSpeaking, isGenerating, speak, stop, playPreGenerated, speakDevice]);

  // Connect the mic into the same Web Audio destination that captures the
  // dictated speech, returning one audio track containing both — so the
  // recorded video includes the voiced terms, not just ambient sound.
  const attachMicToRecording = useCallback((micStream) => {
    try {
      const ctx = audioCtxRef.current;
      if (!ctx) return null;
      if (!recordDestRef.current) recordDestRef.current = ctx.createMediaStreamDestination();
      if (micStream) {
        // Mic -> gain -> limiter (shared with the mic-only path below), into the
        // destination that also carries the tools' own audio.
        buildMicChain(ctx, micStream).connect(recordDestRef.current);
      }
      return recordDestRef.current.stream.getAudioTracks()[0] || null;
    } catch { return null; }
  }, []);

  // Mic-only recording chain, for the devices whose web view cannot record a
  // canvas at all: those sessions save the session audio, and the microphone is
  // the recording's only input — so it gets the same lift and the same limiter
  // as the mixed path. Without it that recording was the phone's plain feed,
  // with the speaker a centimetre away drowning everything in the room.
  // Returns the boosted track, or null when the audio engine is not up yet (the
  // caller then keeps the phone's plain feed).
  const boostMicStream = useCallback((micStream) => {
    try {
      const ctx = audioCtxRef.current;
      if (!ctx || !micStream) return null;
      if (!micOnlyDestRef.current) micOnlyDestRef.current = ctx.createMediaStreamDestination();
      buildMicChain(ctx, micStream).connect(micOnlyDestRef.current);
      return micOnlyDestRef.current.stream.getAudioTracks()[0] || null;
    } catch { return null; }
  }, []);

  // Replace a dead recording destination before a session starts.
  //
  // The mixed destination is created once and reused, and its track can end
  // while the app keeps running. A recorder that attaches to that dead track
  // falls back to the plain microphone for the whole session, so the tools' own
  // words and cues reach the file only acoustically. Starting each session on a
  // live destination keeps a whole take on one audio path. The microphone chain,
  // its lift and its limiter are untouched — only a dead destination is
  // replaced.
  const refreshRecordingDestination = useCallback(() => {
    try {
      const ctx = audioCtxRef.current;
      if (!ctx || ctx.state === 'closed') return false;
      const track = recordDestRef.current?.stream.getAudioTracks()[0];
      if (recordDestRef.current && track && track.readyState === 'live') return true;
      recordDestRef.current = ctx.createMediaStreamDestination();
      return !!recordDestRef.current.stream.getAudioTracks()[0];
    } catch { return false; }
  }, []);

  // Fetch + decode an audio URL into an AudioBuffer for instant playback later.
  const fetchAudioBuffer = useCallback(async (url) => {
    try {
      const ctx = audioCtxRef.current;
      if (!ctx) return null;
      try { await ctx.resume(); } catch {}
      const resp = await fetch(url);
      const ab = await resp.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(ab);
      return audioBuf;
    } catch { return null; }
  }, []);

  // Play a pre-decoded AudioBuffer via Web Audio (captured in recording).
  // Returns a promise that resolves when the audio ends.
  const playAudioBuffer = useCallback(async (buffer, opts = {}) => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if (srcRef.current) { try { srcRef.current.stop(); } catch {} srcRef.current = null; }
    stopEerieBackground();
    releaseNarration();
    try {
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      try { await ctx.resume(); } catch {}
      if (ctx.state !== 'running') return;
      const sNode = ctx.createBufferSource();
      sNode.buffer = buffer;
      if (opts.creepy) sNode.playbackRate.value = 0.8;
      sNode.connect(ctx.destination);
      if (recordDestRef.current) sNode.connect(recordDestRef.current);
      srcRef.current = sNode;
      acquireNarration();
      return new Promise(resolve => {
        sNode.onended = () => { releaseNarration(); srcRef.current = null; resolve(); };
      });
    } catch (err) {
      releaseNarration();
    }
  }, []);

  // Resume the AudioContext (e.g. after getUserMedia suspended it on iOS).
  // This is also the app audio engine's recovery path: the phone's speech/mic
  // session can suspend — or fully close — the context between spoken items,
  // which silenced the trigger cues, the recording's audio mix and the
  // background ambience at the same moment. A closed context is replaced (its
  // recording destination with it, so the next recording attach gets a live
  // mix), and the resume() wait is bounded because iOS can leave a resume
  // hanging forever on an interrupted session.
  const resumeContext = useCallback(async () => {
    try {
      let ctx = audioCtxRef.current;
      if (!ctx || ctx.state === 'closed') {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        audioCtxRef.current = ctx;
        try { recordDestRef.current = ctx.createMediaStreamDestination(); } catch {}
        try { micOnlyDestRef.current = ctx.createMediaStreamDestination(); } catch {}
      }
      if (ctx.state !== 'running') {
        await Promise.race([
          (async () => { try { await ctx.resume(); } catch {} })(),
          new Promise((resolve) => setTimeout(resolve, 1200)),
        ]);
      }
      return ctx.state === 'running';
    } catch { return false; }
  }, []);

  // Play a Sweeper trigger cue (bell/gong/chime) through the same Web Audio
  // context the Tools unlock on their Start tap, connected to the recording
  // destination as well so the cue is captured in the saved evidence video. The
  // speech engine is untouched — the cue sounds in the gap after the current
  // item has finished speaking, which is why a trigger no longer restarts the
  // voice. Resolves once the cue has finished sounding.
  const playCue = useCallback(async (kind, opts = {}) => {
    try {
      // Hold the cue until the engine is actually alive. The phone's speech/mic
      // session can suspend the context between spoken items, and a cue
      // synthesized into a suspended context is silently lost — which is why the
      // trigger symbol played once or twice and then went quiet. Two bounded
      // attempts cover the moment right after an utterance, and the loop always
      // settles: the Sweeper tools release their trigger lock only when this
      // resolves, so it must never hang.
      let ctx = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        await resumeContext();
        ctx = audioCtxRef.current;
        if (ctx && ctx.state === 'running') break;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      if (!ctx || ctx.state !== 'running') return;
      const nodes = [ctx.destination];
      if (recordDestRef.current) nodes.push(recordDestRef.current);
      // The audio-only path — a web view that cannot record a canvas at all,
      // which is every iPhone — records the boosted mic-only destination instead
      // of the mixed one, so the cue is mixed into that stream too. Without it a
      // saved session there carries the cue only acoustically: whatever the
      // phone's own speaker and microphone happened to pass on.
      if (micOnlyDestRef.current) nodes.push(micOnlyDestRef.current);
      const ms = synthesizeCue(ctx, nodes, kind, opts);
      if (ms > 0) {
        // A cue loud enough to move the phone's own sensors mutes them for as
        // long as that cue rings — the crash and the three-note bell are the only
        // two. Spoken items and the quieter chimes leave the sensors listening.
        if (isLoudCue(kind, opts)) markLoudCue(ms);
        await new Promise((resolve) => setTimeout(resolve, ms));
      }
    } catch {}
  }, []);

  return { isSpeaking, isGenerating, narrate, speak, playPreGenerated, playAudioBuffer, fetchAudioBuffer, resumeContext, stop, unlock, attachMicToRecording, boostMicStream, refreshRecordingDestination, playCue };
}