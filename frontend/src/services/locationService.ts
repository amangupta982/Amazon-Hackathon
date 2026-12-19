import {
  CalculateRouteCommand,
  LocationClient,
} from '@aws-sdk/client-location';
import type { CollectionPoint, Shelter } from '../types/api';
import { haversineKm } from '../utils/geo';

export interface SuggestedRoute {
  fromId: string;
  toId: string;
  fromName: string;
  toName: string;
  /** [lng, lat] pairs */
  geometry: [number, number][];
  distanceKm: number;
  durationMinutes: number;
  source: 'amazon-location' | 'mock-location';
  corridorHint: string;
}

const AWS_REGION = import.meta.env.VITE_AWS_REGION as string | undefined;
const ROUTE_CALCULATOR = import.meta.env
  .VITE_LOCATION_ROUTE_CALCULATOR as string | undefined;

export const isAmazonLocationConfigured = Boolean(
  AWS_REGION && ROUTE_CALCULATOR
);

/**
 * Generates realistic intermediate road waypoints between two Delhi NCR points
 * when running in mock/offline mode without live AWS credentials.
 */
function buildMockDelhiRoute(
  from: CollectionPoint,
  to: Shelter
): SuggestedRoute {
  const straightKm = haversineKm(from.lat, from.lng, to.lat, to.lng);
  // Urban Delhi road factor (~1.28x straight-line distance)
  const roadKm = Math.max(0.8, straightKm * 1.28);
  const avgSpeedKmh = 22;
  const durationMinutes = Math.max(5, Math.round((roadKm / avgSpeedKmh) * 60));

  const midLat = (from.lat + to.lat) / 2;
  const midLng = (from.lng + to.lng) / 2;
  // Slight offset to simulate Ring Road / arterial curve
  const offsetLat = (to.lng - from.lng) * 0.08;
  const offsetLng = -(to.lat - from.lat) * 0.08;

  const wp1: [number, number] = [
    from.lng + (midLng - from.lng) * 0.5 + offsetLng * 0.6,
    from.lat + (midLat - from.lat) * 0.5 + offsetLat * 0.6,
  ];
  const wp2: [number, number] = [
    midLng + offsetLng,
    midLat + offsetLat,
  ];
  const wp3: [number, number] = [
    midLng + (to.lng - midLng) * 0.5 + offsetLng * 0.4,
    midLat + (to.lat - midLat) * 0.5 + offsetLat * 0.4,
  ];

  return {
    fromId: from.collectionPointId,
    toId: to.shelterId,
    fromName: from.name,
    toName: to.name,
    geometry: [
      [from.lng, from.lat],
      wp1,
      wp2,
      wp3,
      [to.lng, to.lat],
    ],
    distanceKm: Number(roadKm.toFixed(1)),
    durationMinutes,
    source: 'mock-location',
    corridorHint: `Via ${from.locality} → Ring Road → ${to.locality}`,
  };
}

/**
 * Calculates a suggested route between a collection point and a shelter using
 * Amazon Location Service (`CalculateRouteCommand`), falling back to a local
 * Delhi NCR route estimator when AWS credentials/calculator are not configured.
 */
export async function calculateSuggestedRoute(
  from: CollectionPoint,
  to: Shelter
): Promise<SuggestedRoute> {
  if (isAmazonLocationConfigured && AWS_REGION && ROUTE_CALCULATOR) {
    try {
      const client = new LocationClient({ region: AWS_REGION });
      const res = await client.send(
        new CalculateRouteCommand({
          CalculatorName: ROUTE_CALCULATOR,
          DeparturePosition: [from.lng, from.lat],
          DestinationPosition: [to.lng, to.lat],
          TravelMode: 'Car',
          DistanceUnit: 'Kilometers',
          IncludeLegGeometry: true,
        })
      );

      const summary = res.Summary;
      const lineString = res.Legs?.[0]?.Geometry?.LineString;
      if (summary && lineString && lineString.length >= 2) {
        return {
          fromId: from.collectionPointId,
          toId: to.shelterId,
          fromName: from.name,
          toName: to.name,
          geometry: lineString as [number, number][],
          distanceKm: Number((summary.Distance ?? 0).toFixed(1)),
          durationMinutes: Math.max(
            1,
            Math.round((summary.DurationSeconds ?? 60) / 60)
          ),
          source: 'amazon-location',
          corridorHint: `Amazon Location Service · ${from.locality} → ${to.locality}`,
        };
      }
    } catch {
      // Fall back to mock Delhi route if unauthenticated in local dev
    }
  }

  return buildMockDelhiRoute(from, to);
}
