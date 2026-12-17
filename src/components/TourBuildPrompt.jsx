import React from 'react';
import { RefreshCw } from 'lucide-react';

export default function TourBuildPrompt({ canBuild, onBuild }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4 space-y-3 text-center">
      <p className="text-sm text-foreground">This tour has no investigation stops yet.</p>
      {canBuild ? (
        <>
          <p className="text-xs text-muted-foreground">Building its stops uses manifestation energy. Opening a tour never starts a build on its own.</p>
          <button onClick={onBuild} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-primary-foreground text-xs font-heading uppercase tracking-wider">
            <RefreshCw className="w-3.5 h-3.5" /> Build Tour Stops
          </button>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">Generating stops requires an Explorer plan or higher. Every tour that already has stops stays fully readable on your plan.</p>
      )}
    </div>
  );
}