import React from 'react';
import { isStoryPending } from '@/lib/stopContent';

export default function StoryPendingBadge({ stop, canBuild = false, className = '' }) {
  if (canBuild !== false || !isStoryPending(stop)) return null;
  return (
    <span
      title="Summary available; expanded story details have not been added yet."
      className={`inline-block max-w-full whitespace-nowrap text-[10px] font-body font-normal normal-case tracking-normal text-purple-300/85 ${className}`}
    >
      Story Pending
    </span>
  );
}