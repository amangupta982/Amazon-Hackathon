import type { Bundle, CollectionPoint } from '../types/api';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Haversine distance between two lat/lng coordinates in kilometers. */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function formatKm(km: number): string {
  if (km < 1) {
    return `${Math.round(km * 1000)} m`;
  }
  return `${km.toFixed(1)} km`;
}

export interface NearbyAlternative {
  bundle: Bundle;
  collectionPoint: CollectionPoint;
  distanceKm: number;
}

/**
 * Finds the nearest available alternative bundles to a conflicted bundle's
 * collection point, prioritizing same-item availability and closest distance.
 */
export function findNearbyAlternatives(
  targetBundleId: string,
  bundles: Bundle[],
  collectionPoints: CollectionPoint[],
  limit = 2
): NearbyAlternative[] {
  const cpMap = new Map(
    collectionPoints.map((cp) => [cp.collectionPointId, cp])
  );
  const targetBundle = bundles.find((b) => b.bundleId === targetBundleId);
  const targetCp = targetBundle
    ? cpMap.get(targetBundle.collectionPointId)
    : undefined;

  const targetItems = new Set(targetBundle?.items.map((i) => i.item) ?? []);

  const candidates = bundles
    .filter((b) => b.status === 'available' && b.bundleId !== targetBundleId)
    .map((bundle) => {
      const cp = cpMap.get(bundle.collectionPointId);
      if (!cp) return null;
      const distanceKm = targetCp
        ? haversineKm(targetCp.lat, targetCp.lng, cp.lat, cp.lng)
        : 0;
      const sharesItem = bundle.items.some((i) => targetItems.has(i.item));
      return { bundle, collectionPoint: cp, distanceKm, sharesItem };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  candidates.sort((a, b) => {
    // Prefer closest distance; break ties by matching item type
    if (Math.abs(a.distanceKm - b.distanceKm) > 0.5) {
      return a.distanceKm - b.distanceKm;
    }
    if (a.sharesItem !== b.sharesItem) {
      return a.sharesItem ? -1 : 1;
    }
    return a.distanceKm - b.distanceKm;
  });

  return candidates.slice(0, limit).map(({ bundle, collectionPoint, distanceKm }) => ({
    bundle,
    collectionPoint,
    distanceKm,
  }));
}
