import upgradeTourContent from '@/lib/upgradeTourContent';

// A tour view and its stop views join the same work, including after navigation.
// Jobs are account-scoped; opening a second screen never starts another charge.
const jobs = new Map();
export default function joinStoryBuild(key, tour, stops, onProgress) {
  let job = jobs.get(key);
  if (!job) {
    job = { listeners: new Set(), progress: null };
    jobs.set(key, job);
    const report = (...args) => {
      job.progress = args;
      job.listeners.forEach(listener => listener(...args));
    };
    job.promise = Promise.resolve()
      .then(() => upgradeTourContent(tour, stops, report))
      .finally(() => { jobs.delete(key); job.listeners.clear(); });
  }
  job.listeners.add(onProgress);
  if (job.progress) onProgress(...job.progress);
  return { promise: job.promise, unsubscribe: () => job.listeners.delete(onProgress) };
}