import { AlertTriangle, MapPin, Package, X } from 'lucide-react';
import type { NearbyAlternative } from '../utils/geo';
import { formatKm } from '../utils/geo';

interface ConflictToastProps {
  visible: boolean;
  conflictedBundleId: string | null;
  alternatives: NearbyAlternative[];
  onClaimAlternative: (bundleId: string) => void;
  onDismiss: () => void;
}

export function ConflictToast({
  visible,
  conflictedBundleId,
  alternatives,
  onClaimAlternative,
  onDismiss,
}: ConflictToastProps) {
  if (!visible) return null;

  return (
    <div className="toast-container" role="status" aria-live="polite">
      <div className="conflict-toast">
        <div className="toast-head">
          <div className="toast-title-wrap">
            <span className="toast-icon">
              <AlertTriangle size={18} />
            </span>
            <div>
              <strong>Someone just claimed this, here are 2 nearby alternatives.</strong>
              {conflictedBundleId && (
                <p className="toast-sub">
                  Bundle <code>{conflictedBundleId}</code> was picked up moments ago.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            className="toast-close"
            onClick={onDismiss}
            aria-label="Dismiss notification"
          >
            <X size={16} />
          </button>
        </div>

        {alternatives.length > 0 ? (
          <div className="toast-alts">
            {alternatives.map(({ bundle, collectionPoint, distanceKm }) => (
              <div key={bundle.bundleId} className="toast-alt-card">
                <div className="toast-alt-info">
                  <div className="toast-alt-title">
                    <Package size={14} />
                    <strong>{bundle.bundleId}</strong>
                    <span className="pill pill-warm">{bundle.qty} items</span>
                  </div>
                  <div className="toast-alt-meta">
                    <span>
                      <MapPin size={12} /> {collectionPoint.locality} (
                      {formatKm(distanceKm)})
                    </span>
                    <span>
                      {bundle.items
                        .map((i) => `${i.qty} ${i.item}s`)
                        .join(' + ')}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => onClaimAlternative(bundle.bundleId)}
                >
                  Claim
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="toast-sub">
            No other available bundles right now — check back shortly!
          </p>
        )}
      </div>
    </div>
  );
}
