// Access, balance, pending-operation and rate-limit errors pause the build.
// A provider failure that was refunded may use the existing bounded fallback.
export function isStoryBuildBlocked(error) {
  return error?.status === 429 || Boolean(error?.reason && !error.reason.includes('_refunded'));
}