import React, { useState } from 'react';
import { Trash2, EyeOff, Loader2, AlertTriangle } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { toast } from '@/components/ui/use-toast';

// Admin-only moderation for evidence shared to the Community Map.
// Hide pulls the sighting off the public map (is_private) while leaving it in
// the recorder's own journal. Delete removes the record for good, two taps.
export default function AdminEvidenceActions({ evidence, onRemoved, compact = false }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(null); // 'hide' | 'delete'

  const iconSize = compact ? 'w-2.5 h-2.5' : 'w-3 h-3';
  const textSize = compact ? 'text-[10px]' : 'text-[11px]';

  // Leaflet closes a popup on inner clicks unless the event is contained.
  const stop = (e) => e.stopPropagation();

  const hide = async (e) => {
    stop(e);
    setBusy('hide');
    try {
      await base44.entities.Evidence.update(evidence.id, { is_private: true });
      toast({
        title: 'Sighting hidden',
        description: `"${evidence.title}" is off the Community Map. The recorder still has it in their journal.`,
      });
      onRemoved?.(evidence);
    } catch (error) {
      toast({ title: 'Could not hide sighting', description: error?.message || 'Please try again.', variant: 'destructive' });
      setBusy(null);
    }
  };

  const remove = async (e) => {
    stop(e);
    setBusy('delete');
    try {
      await base44.entities.Evidence.delete(evidence.id);
      toast({ title: 'Evidence deleted', description: `"${evidence.title}" was removed from the Community Map.` });
      onRemoved?.(evidence);
    } catch (error) {
      toast({ title: 'Could not delete evidence', description: error?.message || 'Please try again.', variant: 'destructive' });
      setBusy(null);
      setConfirming(false);
    }
  };

  if (confirming) {
    return (
      <span className={`inline-flex items-center gap-1.5 ${textSize}`}>
        <AlertTriangle className={`${iconSize} text-destructive shrink-0`} />
        <button
          onClick={remove}
          disabled={busy === 'delete'}
          className="flex items-center gap-1 font-semibold text-destructive hover:underline disabled:opacity-60"
        >
          {busy === 'delete' ? <Loader2 className={`${iconSize} animate-spin`} /> : 'Delete for good'}
        </button>
        <button
          onClick={(e) => { stop(e); setConfirming(false); }}
          disabled={busy === 'delete'}
          className="text-muted-foreground hover:underline disabled:opacity-60"
        >
          Cancel
        </button>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2.5">
      <button
        onClick={hide}
        disabled={busy === 'hide'}
        className={`flex items-center gap-1 ${textSize} text-amber-400 hover:underline disabled:opacity-60`}
        title="Admin: hide from the Community Map (kept in the recorder's journal)"
      >
        {busy === 'hide' ? <Loader2 className={`${iconSize} animate-spin`} /> : <EyeOff className={iconSize} />} Hide
      </button>
      <button
        onClick={(e) => { stop(e); setConfirming(true); }}
        className={`flex items-center gap-1 ${textSize} text-destructive hover:underline`}
        title="Admin: delete this evidence"
      >
        <Trash2 className={iconSize} /> Delete
      </button>
    </span>
  );
}