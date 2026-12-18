import React from 'react';
import { Link } from 'react-router-dom';
import { isStoryPending } from '@/lib/stopContent';

export default function StoryPendingNotice({ stop, canBuild }) {
  if (!isStoryPending(stop)) return null;
  return (
    <div role="note" className="space-y-2 rounded-xl border border-accent/40 bg-accent/10 p-3">
      <p className="text-xs font-heading uppercase tracking-wider text-accent-foreground">Story Pending · Not Fully Built</p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        This stop still has summary-length content. The full historical or paranormal write-up has not been completed yet. You can continue reading what is available.
      </p>
      {!canBuild && (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">Explorer or higher can generate full write-ups using manifestation energy.</p>
          <Link to="/dashboard" className="inline-flex min-h-[44px] items-center text-xs font-heading uppercase tracking-wider text-primary underline underline-offset-4">View Generation Plans</Link>
        </>
      )}
    </div>
  );
}