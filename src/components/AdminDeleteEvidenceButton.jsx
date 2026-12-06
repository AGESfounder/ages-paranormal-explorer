import React, { useState } from 'react';
import { Trash2, Loader2, AlertTriangle } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { toast } from '@/components/ui/use-toast';

// Admin-only hard delete for evidence shared to the Community Map. Two taps:
// the first arms it, the second removes the record for good.
export default function AdminDeleteEvidenceButton({ evidence, onDeleted, compact = false }) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const iconSize = compact ? 'w-2.5 h-2.5' : 'w-3 h-3';
  const textSize = compact ? 'text-[10px]' : 'text-[11px]';

  // Leaflet closes a popup on inner clicks unless the event is contained.
  const stop = (e) => e.stopPropagation();

  const remove = async (e) => {
    stop(e);
    setDeleting(true);
    try {
      await base44.entities.Evidence.delete(evidence.id);
      toast({ title: 'Evidence deleted', description: `"${evidence.title}" was removed from the Community Map.` });
      onDeleted?.(evidence);
    } catch (error) {
      toast({ title: 'Could not delete evidence', description: error?.message || 'Please try again.', variant: 'destructive' });
      setDeleting(false);
      setConfirming(false);
    }
  };

  if (confirming) {
    return (
      <span className={`inline-flex items-center gap-1.5 ${textSize}`}>
        <AlertTriangle className={`${iconSize} text-destructive shrink-0`} />
        <button
          onClick={remove}
          disabled={deleting}
          className="flex items-center gap-1 font-semibold text-destructive hover:underline disabled:opacity-60"
        >
          {deleting ? <Loader2 className={`${iconSize} animate-spin`} /> : 'Delete for good'}
        </button>
        <button
          onClick={(e) => { stop(e); setConfirming(false); }}
          disabled={deleting}
          className="text-muted-foreground hover:underline disabled:opacity-60"
        >
          Cancel
        </button>
      </span>
    );
  }

  return (
    <button
      onClick={(e) => { stop(e); setConfirming(true); }}
      className={`flex items-center gap-1 ${textSize} text-destructive hover:underline`}
      title="Admin: delete this evidence"
    >
      <Trash2 className={iconSize} /> Delete
    </button>
  );
}