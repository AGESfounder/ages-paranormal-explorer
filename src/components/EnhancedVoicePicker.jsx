import React, { useState, useEffect, useRef } from 'react';
import { Play, Square } from 'lucide-react';
import { paidSpeech } from '@/lib/paidAi';
import {
  VOICE_GROUPS, getEnhancedVoice, setEnhancedVoice,
  DELIVERY_PRESETS, getDelivery, setDelivery, applyDeliveryToAudio,
} from '@/lib/enhancedVoice';

// Picks the voice Enhanced narration asks the server for, and how it is
// delivered. The service's voices are all bright, so the delivery (slower and
// pitched down) is what makes narration sound like the house rather than an
// announcer. Every live narration and every offline download reads both
// preferences; a saved tour keeps the voice it was downloaded with.
const PREVIEW_TEXT = 'The fog gathers at the gate. Something inside is listening.';

export default function EnhancedVoicePicker() {
  const [voice, setVoice] = useState(getEnhancedVoice);
  const [delivery, setDeliveryId] = useState(() => getDelivery().id);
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

  const chooseDelivery = (id) => {
    stopPreview();
    setError(null);
    setDeliveryId(id);
    setDelivery(id);
  };

  const preview = async () => {
    if (previewing) { stopPreview(); return; }
    setError(null);
    setPreviewing(true);
    try {
      const result = await paidSpeech({ text: PREVIEW_TEXT, voice });
      const audio = new Audio(result.url);
      applyDeliveryToAudio(audio);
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
        <p className="text-[10px] text-muted-foreground">The voice for server-generated narration. Saved tours keep the voice they were downloaded with.</p>
      </div>
      {VOICE_GROUPS.map((group) => (
        <div key={group.id} className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[11px] font-heading uppercase tracking-wider text-primary">{group.label}</p>
            <p className="text-[10px] text-muted-foreground">{group.hint}</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {group.voices.map((v) => {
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
        </div>
      ))}
      <div className="pt-1">
        <p className="text-sm text-foreground">Delivery</p>
        <p className="text-[10px] text-muted-foreground mb-2">How the voice is played — this is what makes it sound haunted. Applies to saved tours too.</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {DELIVERY_PRESETS.map((d) => {
            const active = d.id === delivery;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => chooseDelivery(d.id)}
                aria-pressed={active}
                className={`text-left rounded-lg border px-3 py-2 transition-colors min-h-[44px] ${
                  active
                    ? 'border-primary/60 bg-primary/10'
                    : 'border-border/50 bg-secondary/20 hover:bg-secondary/40'
                }`}
              >
                <span className={`block font-heading text-xs uppercase tracking-wider ${active ? 'text-primary' : 'text-foreground'}`}>
                  {d.label}
                </span>
                <span className="block text-[10px] text-muted-foreground">{d.tone}</span>
              </button>
            );
          })}
        </div>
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