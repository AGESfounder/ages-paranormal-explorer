import React from 'react';
import { isStoryPending } from '@/lib/stopContent';

export default function StoryPendingBadge({ stop, className = '' }) {
  if (!isStoryPending(stop)) return null;
  return (
    <span
      title="Not fully built: this stop still has summary-length history or paranormal content."
      className={`inline-flex max-w-full items-center rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[10px] font-heading uppercase tracking-wider text-accent-foreground ${className}`}
    >
      Story Pending
    </span>
  );
}