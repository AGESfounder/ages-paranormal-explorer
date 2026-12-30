import React from 'react';
import { Link } from 'react-router-dom';
import { isStoryPending } from '@/lib/stopContent';

export default function StoryPendingNotice({ stop, canBuild }) {
  if (canBuild !== false || !isStoryPending(stop)) return null;
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="min-h-[44px] cursor-pointer py-3 text-[11px] text-purple-300/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">About this story</summary>
      <div className="space-y-2 pb-2 leading-relaxed">
        <p>Some history or paranormal details are available as a summary. Expanded details have not been added yet; the available story is ready to explore.</p>
        {!canBuild && (
          <>
            <p>Explorer or higher can generate expanded accounts using manifestation energy.</p>
            <Link to="/dashboard" className="inline-flex min-h-[44px] items-center text-xs text-primary underline underline-offset-4">View Generation Plans</Link>
          </>
        )}
      </div>
    </details>
  );
}