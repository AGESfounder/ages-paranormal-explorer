import React from 'react';

export default function NarrationRetryAction({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[44px] shrink-0 rounded-md border border-border bg-secondary px-3 text-sm font-medium text-foreground hover:bg-muted"
    >
      Play audio
    </button>
  );
}