import { Navigation } from 'lucide-react';
import type { SuggestedRoute } from '../services/locationService';
import type {
  Bundle,
  Claim,
  CollectionPoint,
  Shelter,
  ShelterRequest,
  Urgency,
} from '../types/api';

interface DelhiMapProps {
  collectionPoints: CollectionPoint[];
  shelters: Shelter[];
  bundles: Bundle[];
  requests: ShelterRequest[];
  claims?: Claim[];
  selectedCpId: string | null;
  selectedShelterId: string | null;
  suggestedRoute?: SuggestedRoute | null;
  onSelectCp: (cpId: string | null) => void;
  onSelectShelter: (shelterId: string) => void;
}

// Bounding box for Delhi NCR seed coordinates
const MIN_LAT = 28.525;
const MAX_LAT = 28.73;
const MIN_LNG = 77.075;
const MAX_LNG = 77.345;
const WIDTH = 640;
const HEIGHT = 360;
const PAD = 28;

function project(lat: number, lng: number): { x: number; y: number } {
  const x =
    PAD + ((lng - MIN_LNG) / (MAX_LNG - MIN_LNG)) * (WIDTH - PAD * 2);
  const y =
    HEIGHT -
    PAD -
    ((lat - MIN_LAT) / (MAX_LAT - MIN_LAT)) * (HEIGHT - PAD * 2);
  return { x, y };
}

const URGENCY_RANK: Record<Urgency, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export function DelhiMap({
  collectionPoints,
  shelters,
  bundles,
  requests,
  claims = [],
  selectedCpId,
  selectedShelterId,
  suggestedRoute = null,
  onSelectCp,
  onSelectShelter,
}: DelhiMapProps) {
  const cpMap = new Map(collectionPoints.map((cp) => [cp.collectionPointId, cp]));
  const shelterMap = new Map(shelters.map((s) => [s.shelterId, s]));
  const bundleMap = new Map(bundles.map((b) => [b.bundleId, b]));

  const availableByCp = new Map<string, number>();
  for (const b of bundles) {
    if (b.status === 'available') {
      availableByCp.set(
        b.collectionPointId,
        (availableByCp.get(b.collectionPointId) ?? 0) + 1
      );
    }
  }

  const shelterUrgency = new Map<string, Urgency>();
  for (const r of requests) {
    if (r.status === 'open' || r.status === 'in_progress') {
      const prev = shelterUrgency.get(r.shelterId);
      if (!prev || URGENCY_RANK[r.urgency] > URGENCY_RANK[prev]) {
        shelterUrgency.set(r.shelterId, r.urgency);
      }
    }
  }

  const activeRoutes = claims
    .filter((c) => c.status === 'active' || c.status === 'needs_review')
    .map((c) => {
      const bundle = bundleMap.get(c.bundleId);
      const cp = bundle ? cpMap.get(bundle.collectionPointId) : undefined;
      const shl = shelterMap.get(c.shelterId);
      if (!cp || !shl) return null;
      return {
        claimId: c.claimId,
        from: project(cp.lat, cp.lng),
        to: project(shl.lat, shl.lng),
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  const suggestedPoints = suggestedRoute
    ? suggestedRoute.geometry
        .map(([lng, lat]) => project(lat, lng))
        .map((p) => `${p.x},${p.y}`)
        .join(' ')
    : null;

  return (
    <div className="map-card">
      <div className="map-header">
        <div>
          <h3>Delhi NCR Relief Map</h3>
          <p className="muted-sm">
            Tap a collection hub to filter bundles, or a shelter to set destination
          </p>
        </div>
        {selectedCpId && (
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => onSelectCp(null)}
          >
            Show all hubs
          </button>
        )}
      </div>

      <div className="map-svg-wrap">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="delhi-svg"
          role="img"
          aria-label="Delhi NCR collection points and night shelters map"
        >
          <defs>
            <linearGradient id="mapBg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F5EFE6" />
              <stop offset="100%" stopColor="#EDE4D6" />
            </linearGradient>
          </defs>

          <rect width={WIDTH} height={HEIGHT} rx="14" fill="url(#mapBg)" />

          {/* Subtle Ring Road & Yamuna river geography */}
          <path
            d="M 415 10 C 405 90, 445 140, 435 210 C 425 275, 455 315, 470 355"
            fill="none"
            stroke="#C7D8DF"
            strokeWidth="12"
            strokeLinecap="round"
            opacity="0.7"
          />
          <ellipse
            cx="320"
            cy="190"
            rx="155"
            ry="105"
            fill="none"
            stroke="#DFD5C5"
            strokeWidth="2"
            strokeDasharray="6 6"
          />
          <text x="448" y="340" className="map-water-label">
            Yamuna
          </text>

          {/* Active delivery routes */}
          {activeRoutes.map((route) => (
            <line
              key={route.claimId}
              x1={route.from.x}
              y1={route.from.y}
              x2={route.to.x}
              y2={route.to.y}
              stroke="#D9822B"
              strokeWidth="2.5"
              strokeDasharray="5 4"
              opacity="0.7"
            />
          ))}

          {/* Amazon Location Service suggested route for claimed bundle */}
          {suggestedPoints && (
            <g>
              <polyline
                points={suggestedPoints}
                fill="none"
                stroke="#C85A32"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.22"
              />
              <polyline
                points={suggestedPoints}
                fill="none"
                stroke="#C85A32"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          )}

          {/* Shelters */}
          {shelters.map((shl) => {
            const { x, y } = project(shl.lat, shl.lng);
            const urg = shelterUrgency.get(shl.shelterId);
            const isSelected = selectedShelterId === shl.shelterId;
            const fill =
              urg === 'critical'
                ? '#B9382C'
                : urg === 'high'
                  ? '#D9822B'
                  : '#1F4E46';

            return (
              <g
                key={shl.shelterId}
                transform={`translate(${x}, ${y})`}
                className="map-pin"
                onClick={() => onSelectShelter(shl.shelterId)}
              >
                {urg === 'critical' && (
                  <circle r="15" fill="#B9382C" opacity="0.18" />
                )}
                {isSelected && (
                  <circle
                    r="14"
                    fill="none"
                    stroke="#1E242B"
                    strokeWidth="2.2"
                  />
                )}
                <rect
                  x="-9"
                  y="-9"
                  width="18"
                  height="18"
                  rx="5"
                  fill={fill}
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
                <text y="3.5" textAnchor="middle" className="map-pin-icon">
                  S
                </text>
                <text
                  y="21"
                  textAnchor="middle"
                  className="map-label map-label-shelter"
                >
                  {shl.locality}
                </text>
              </g>
            );
          })}

          {/* Collection Points */}
          {collectionPoints.map((cp) => {
            const { x, y } = project(cp.lat, cp.lng);
            const count = availableByCp.get(cp.collectionPointId) ?? 0;
            const isSelected = selectedCpId === cp.collectionPointId;

            return (
              <g
                key={cp.collectionPointId}
                transform={`translate(${x}, ${y})`}
                className="map-pin"
                onClick={() =>
                  onSelectCp(isSelected ? null : cp.collectionPointId)
                }
              >
                {isSelected && (
                  <circle
                    r="18"
                    fill="none"
                    stroke="#C85A32"
                    strokeWidth="2.5"
                  />
                )}
                <circle
                  r="13"
                  fill={count > 0 ? '#C85A32' : '#9C948A'}
                  stroke="#FFFFFF"
                  strokeWidth="2.2"
                />
                <text y="4" textAnchor="middle" className="map-pin-count">
                  {count}
                </text>
                <text y="-17" textAnchor="middle" className="map-label">
                  {cp.locality}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="map-legend">
        <span className="legend-item">
          <span className="legend-dot dot-cp" /> Collection Hub (available bundles)
        </span>
        <span className="legend-item">
          <span className="legend-dot dot-shl" /> Shelter
        </span>
        <span className="legend-item">
          <span className="legend-dot dot-crit" /> Critical Need
        </span>
      </div>

      {suggestedRoute && (
        <div className="route-summary-bar">
          <div className="route-summary-left">
            <span className="route-badge">
              <Navigation size={14} />
              Suggested Route
            </span>
            <div>
              <strong>
                {suggestedRoute.fromName} → {suggestedRoute.toName}
              </strong>
              <p className="muted-xs">{suggestedRoute.corridorHint}</p>
            </div>
          </div>
          <div className="route-metrics">
            <span className="pill pill-warm">{suggestedRoute.distanceKm} km</span>
            <span className="pill pill-pine">~{suggestedRoute.durationMinutes} min</span>
          </div>
        </div>
      )}
    </div>
  );
}
