import React from 'react';
import { Smartphone, Sparkles } from 'lucide-react';

// Narration mode toggle — lets users switch between Device (free, client-side
// TTS) and Enhanced (server-side GenerateSpeech, costs narration energy).
//
// Tiers without Enhanced access (Observer/Seeker/Technician) still see both
// options with Device selected, so pressing Enhanced raises the upgrade
// prompt instead of the choice being hidden.
//
// Props:
//   mode: 'device' | 'enhanced' — current narration mode
//   setMode: (mode) => void — change the mode
//   canEnhance: boolean — whether the user can use Enhanced narration
//   onUpgradeRequest: () => void — called when a locked Enhanced is pressed
export default function NarrationToggle({ mode, setMode, canEnhance, onUpgradeRequest, className = '', label = 'Tour Narration' }) {
  // A stored 'enhanced' preference from an expired plan must not read as the
  // active mode: without Enhanced access, Device is the mode in effect.
  const active = canEnhance ? mode : 'device';

  const pressEnhanced = () => {
    if (canEnhance) { setMode('enhanced'); return; }
    if (onUpgradeRequest) onUpgradeRequest();
  };

  return (
    <div className={`flex justify-end ${className}`}>
      <div className="inline-block text-right">
        <span className="block text-xs font-heading uppercase tracking-wider text-white text-center mb-1">{label}</span>
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-card/50 border border-border/50">
          <button
            onClick={() => setMode('device')}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-heading uppercase tracking-wider transition-colors ${active === 'device' ? 'bg-primary/20 text-primary' : 'text-muted-foreground hover:text-foreground'}`}
          >
            <Smartphone className="w-3 h-3" />
            Device
            <span className="text-[9px] opacity-60 font-mono">Free</span>
          </button>
          <button
            onClick={pressEnhanced}
            aria-disabled={!canEnhance && !onUpgradeRequest}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-heading uppercase tracking-wider transition-colors ${active === 'enhanced' ? 'bg-primary/20 text-primary' : 'text-muted-foreground hover:text-foreground'} ${!canEnhance && !onUpgradeRequest ? 'opacity-50 cursor-default' : ''}`}
          >
            <Sparkles className="w-3 h-3" />
            Enhanced
          </button>
        </div>
      </div>
    </div>
  );
}