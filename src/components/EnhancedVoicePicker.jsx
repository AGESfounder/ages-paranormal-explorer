import React, { useState, useEffect, useRef } from 'react';
import { Play, Square } from 'lucide-react';
import { paidSpeech } from '@/lib/paidAi';
import { ENHANCED_VOICES, getEnhancedVoice, setEnhancedVoice } from '@/lib/enhancedVoice';

// Picks the voice Enhanced narration asks the server for. Every live narration
// and every offline download reads this preference; a saved tour keeps the
// audio it was downloaded with.
const PREVIEW_TEXT = 'The fog gathers at the gate. Something inside is listening.';

export default function EnhancedVoicePicker() {
  const [voice, setVoice] = useState(getEnhancedVoice);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState(null);
  const audioRef = useRef(null);

  const stopPreview = () => {
    if (audioRef.current) { try { audioRef.current.pause(); } catch {} audioRef.current = null; }
    setPreviewing(false);
  };

  useEffect(() => () => {
    if (audioRef.current) { try { audioRef.current.pause(); } catch {} }
  }, []);

  const choose = (id) => {
    stopPreview();
    setError(null);
    setVoice(id);
    setEnhancedVoice(id);
  };

  const preview = async () => {
    if (previewing) { stopPreview(); return; }
    setError(null);
    setPreviewing(true);
    try {
      const result = await paidSpeech({ text: PREVIEW_TEXT, voice });
      const audio = new Audio(result.url);
      audioRef.current = audio;
      audio.onended = () => { audioRef.current = null; setPreviewing(false); };
      audio.onerror = () => { audioRef.current = null; setPreviewing(false); };
      await audio.play();
    } catch (e) {
      stopPreview();
      setError(e?.message || 'Could not play the preview.');
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm text-foreground">Enhanced Narration Voice</p>
        <p className="text-[10px] text-muted-foreground">The voice used for server-generated narration. Saved tours keep the voice they were downloaded with.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {ENHANCED_VOICES.map((v) => {
          const active = v.id === voice;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => choose(v.id)}
              aria-pressed={active}
              className={`text-left rounded-lg border px-3 py-2 transition-colors min-h-[44px] ${
                active
                  ? 'border-primary/60 bg-primary/10'
                  : 'border-border/50 bg-secondary/20 hover:bg-secondary/40'
              }`}
            >
              <span className={`block font-heading text-xs uppercase tracking-wider ${active ? 'text-primary' : 'text-foreground'}`}>
                {v.label}
              </span>
              <span className="block text-[10px] text-muted-foreground">{v.tone}</span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={preview}
          className="inline-flex items-center gap-2 rounded-lg border border-border/50 bg-secondary/20 px-3 py-2 text-xs text-foreground hover:bg-secondary/40 transition-colors min-h-[44px]"
        >
          {previewing
            ? <><Square className="w-3.5 h-3.5" /> Stop</>
            : <><Play className="w-3.5 h-3.5" /> Preview</>}
        </button>
        <span className="text-[10px] text-muted-foreground">Preview uses narration energy</span>
      </div>
      {error && <p className="text-[11px] text-destructive">{error}</p>}
    </div>
  );
}