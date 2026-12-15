import type { Activity } from './types';

/**
 * Merge an incoming activity with the record already stored under the same id.
 *
 * Re-importing a lighter export (e.g. the CSV alone) produces records with no route
 * and only an average-HR proxy. Those must not erase the richer detail stored from an
 * earlier FIT/GPX import. Rule: when the stored record came from FIT or GPX and the
 * incoming one does not, keep the stored detail fields; otherwise the incoming record
 * wins, but a missing field never clears a stored one.
 */
export function mergeActivity(incoming: Activity, existing: Activity | undefined): Activity {
  if (!existing) return incoming;
  const richStored = existing.source === 'fit' || existing.source === 'gpx';
  const richIncoming = incoming.source === 'fit' || incoming.source === 'gpx';
  if (richStored && !richIncoming) {
    return {
      ...incoming,
      source: existing.source,
      route: existing.route ?? incoming.route,
      elevationProfile: existing.elevationProfile ?? incoming.elevationProfile,
      splits: existing.splits ?? incoming.splits,
      hrHistogram: existing.hrHistogram ?? incoming.hrHistogram,
      avgHr: existing.avgHr ?? incoming.avgHr,
      maxHr: existing.maxHr ?? incoming.maxHr,
    };
  }
  return {
    ...incoming,
    route: incoming.route ?? existing.route,
    elevationProfile: incoming.elevationProfile ?? existing.elevationProfile,
    splits: incoming.splits ?? existing.splits,
    hrHistogram: incoming.hrHistogram ?? existing.hrHistogram,
  };
}
