import React from 'react';
import { Sparkles } from 'lucide-react';
import { isStoryPending } from '@/lib/stopContent';

// Marks a stop whose full write-up has not been generated yet. Without this a
// stop still sitting on its build summary reads as a thin, poor tour rather
// than an unfinished one. A human-validated tour never shows it.
export default function StoryPendingBadge({ stop, verified = false, className = '' }) {
  if (verified || !isStoryPending(stop)) return null;
  return (
    <span
      title="This stop's full write-up hasn't been generated yet."
      className={`shrink-0 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/40 text-purple-300 text-[9px] font-heading uppercase tracking-wider ${className}`}
    >
      <Sparkles className="w-2.5 h-2.5" /> Story Pending
    </span>
  );
}