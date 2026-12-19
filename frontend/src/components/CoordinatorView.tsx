import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Package,
  RefreshCw,
  RotateCcw,
  Truck,
} from 'lucide-react';
import type {
  Bundle,
  Claim,
  RequestStatus,
  ShelterRequest,
} from '../types/api';
import { ApiError } from '../api/mockServer';

interface CoordinatorViewProps {
  api: ReturnType<typeof import('../api/client').createApiClient>;
}

type CoordTab = 'stock' | 'requests' | 'claims';

export function CoordinatorView({ api }: CoordinatorViewProps) {
  const { collectionPoints, shelters } = useMemo(
    () => api.getReferenceData(),
    [api]
  );

  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [requests, setRequests] = useState<ShelterRequest[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [tab, setTab] = useState<CoordTab>('stock');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const getErrorMessage = (err: unknown, fallback: string): string => {
    if (err instanceof ApiError) return err.message || fallback;
    if (err instanceof Error && err.message) return err.message;
    return fallback;
  };

  const cpMap = useMemo(
    () => new Map(collectionPoints.map((c) => [c.collectionPointId, c])),
    [collectionPoints]
  );
  const shelterMap = useMemo(
    () => new Map(shelters.map((s) => [s.shelterId, s])),
    [shelters]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bRes, rRes, cRes] = await Promise.all([
        api.listBundles(),
        api.listRequests(),
        api.listClaims(),
      ]);
      setBundles(bRes.items);
      setRequests(rRes.items);
      setClaims(cRes.items);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, 'Failed to load coordinator dashboard.'));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const metrics = useMemo(() => {
    const availableBundles = bundles.filter((b) => b.status === 'available');
    const claimedBundles = bundles.filter((b) => b.status === 'claimed');
    const deliveredBundles = bundles.filter((b) => b.status === 'delivered');

    const availableItems = availableBundles.reduce((acc, b) => acc + b.qty, 0);
    const openRequests = requests.filter(
      (r) => r.status === 'open' || r.status === 'in_progress'
    );
    const criticalCount = openRequests.filter(
      (r) => r.urgency === 'critical'
    ).length;
    const activeClaims = claims.filter((c) => c.status === 'active').length;

    return {
      availableCount: availableBundles.length,
      availableItems,
      claimedCount: claimedBundles.length,
      deliveredCount: deliveredBundles.length,
      openRequestsCount: openRequests.length,
      criticalCount,
      activeClaims,
    };
  }, [bundles, requests, claims]);

  async function handleUpdateRequestStatus(
    requestId: string,
    status: RequestStatus
  ) {
    setBanner(null);
    setErrorBanner(null);
    try {
      await api.updateRequest(requestId, { status });
      await loadData();
      setBanner(`Request ${requestId} marked as ${status}.`);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, `Failed to update request ${requestId}.`));
    }
  }

  async function handleReleaseClaim(claimId: string) {
    setBanner(null);
    setErrorBanner(null);
    try {
      await api.releaseClaim(claimId);
      await loadData();
      setBanner(`Released claim ${claimId}.`);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, `Failed to release claim ${claimId}.`));
    }
  }

  async function handleCompleteClaim(claim: Claim) {
    setBanner(null);
    setErrorBanner(null);
    try {
      await api.completeDelivery({
        claimId: claim.claimId,
        requestId: claim.requestId ?? null,
      });
      await loadData();
      setBanner(`Marked claim ${claim.claimId} delivered.`);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, `Failed to complete claim ${claim.claimId}.`));
    }
  }

  async function handleFlagNeedsReview(claimId: string) {
    setBanner(null);
    setErrorBanner(null);
    try {
      await api.flagClaimNeedsReview(
        claimId,
        'Coordinator flagged for pickup/quantity verification'
      );
      await loadData();
      setBanner(`Flagged claim ${claimId} as needs_review.`);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, `Failed to flag claim ${claimId}.`));
    }
  }

  async function handleResetDemo() {
    api.resetMockData();
    await loadData();
    setBanner('Mock OpenAPI dataset reset to initial seed state.');
  }

  return (
    <div className="role-view">
      {errorBanner && (
        <div className="error-banner" role="alert">
          <span>{errorBanner}</span>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setErrorBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {banner && (
        <div className="success-banner">
          <CheckCircle2 size={16} />
          <span>{banner}</span>
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Available Stock</span>
          <strong className="kpi-value">{metrics.availableItems} pcs</strong>
          <span className="kpi-sub">{metrics.availableCount} bundles ready</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Active Claims</span>
          <strong className="kpi-value">{metrics.activeClaims}</strong>
          <span className="kpi-sub">Volunteers en route</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Open Requests</span>
          <strong className="kpi-value">{metrics.openRequestsCount}</strong>
          <span className="kpi-sub kpi-crit">
            {metrics.criticalCount} critical
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Delivered</span>
          <strong className="kpi-value">{metrics.deliveredCount}</strong>
          <span className="kpi-sub">Completed bundles</span>
        </div>
      </div>

      <div className="coord-toolbar">
        <div className="tab-strip">
          <button
            type="button"
            className={`tab-btn ${tab === 'stock' ? 'tab-active' : ''}`}
            onClick={() => setTab('stock')}
          >
            <Package size={15} />
            Stock
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'requests' ? 'tab-active' : ''}`}
            onClick={() => setTab('requests')}
          >
            <ClipboardList size={15} />
            Requests ({requests.length})
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === 'claims' ? 'tab-active' : ''}`}
            onClick={() => setTab('claims')}
          >
            <Truck size={15} />
            Claims ({claims.length})
          </button>
        </div>

        <div className="coord-actions">
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={loadData}
            disabled={loading}
          >
            <RefreshCw size={14} />
            Sync
          </button>
          {api.isMock && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={handleResetDemo}
            >
              <Activity size={14} />
              Reset Seed
            </button>
          )}
        </div>
      </div>

      {tab === 'stock' && (
        <section className="section-card">
          <div className="section-head">
            <h3>Hub Inventory Breakdown</h3>
          </div>
          <div className="card-list">
            {collectionPoints.map((cp) => {
              const cpBundles = bundles.filter(
                (b) => b.collectionPointId === cp.collectionPointId
              );
              const avail = cpBundles.filter((b) => b.status === 'available');
              const claimed = cpBundles.filter((b) => b.status === 'claimed');
              const deliv = cpBundles.filter((b) => b.status === 'delivered');
              const total = cpBundles.length || 1;

              return (
                <div key={cp.collectionPointId} className="item-card hub-card">
                  <div className="hub-top">
                    <div>
                      <strong>{cp.name}</strong>
                      <p className="muted-sm">
                        {cp.locality} · {cp.openHours}
                      </p>
                    </div>
                    <span className="pill pill-warm">
                      {avail.reduce((s, b) => s + b.qty, 0)} pcs avail
                    </span>
                  </div>
                  <div className="progress-bar" aria-label="Stock distribution">
                    <div
                      className="prog-avail"
                      style={{ width: `${(avail.length / total) * 100}%` }}
                    />
                    <div
                      className="prog-claimed"
                      style={{ width: `${(claimed.length / total) * 100}%` }}
                    />
                    <div
                      className="prog-deliv"
                      style={{ width: `${(deliv.length / total) * 100}%` }}
                    />
                  </div>
                  <div className="hub-counts">
                    <span>{avail.length} available</span>
                    <span>{claimed.length} claimed</span>
                    <span>{deliv.length} delivered</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {tab === 'requests' && (
        <section className="section-card">
          <div className="section-head">
            <h3>All Shelter Requests</h3>
          </div>
          <div className="card-list">
            {requests.map((req) => {
              const shl = shelterMap.get(req.shelterId);
              return (
                <div key={req.requestId} className="item-card">
                  <div className="item-card-main">
                    <div className="item-title-row">
                      <strong>{shl?.name ?? req.shelterId}</strong>
                      <span className={`pill urgency-${req.urgency}`}>
                        {req.urgency}
                      </span>
                      <span className={`pill status-${req.status}`}>
                        {req.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="muted-sm">
                      Needs <strong>{req.qty} {req.item}s</strong>
                      {req.notes ? ` — ${req.notes}` : ''}
                    </p>
                  </div>
                  <select
                    aria-label={`Update status for ${req.requestId}`}
                    className="status-select"
                    value={req.status}
                    onChange={(e) =>
                      handleUpdateRequestStatus(
                        req.requestId,
                        e.target.value as RequestStatus
                      )
                    }
                  >
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="fulfilled">Fulfilled</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {tab === 'claims' && (
        <section className="section-card">
          <div className="section-head">
            <h3>Volunteer Claims & Deliveries</h3>
          </div>
          <div className="card-list">
            {claims.map((claim) => {
              const bundle = bundles.find((b) => b.bundleId === claim.bundleId);
              const cp = bundle
                ? cpMap.get(bundle.collectionPointId)
                : undefined;
              const shl = shelterMap.get(claim.shelterId);

              return (
                <div key={claim.claimId} className="item-card">
                  <div className="item-card-main">
                    <div className="item-title-row">
                      <strong>
                        {claim.claimId} · {claim.bundleId}
                      </strong>
                      <span className={`pill claim-${claim.status}`}>
                        {claim.status.replace('_', ' ')}
                      </span>
                    </div>
                    <p className="muted-sm">
                      Volunteer: <strong>{claim.volunteerId}</strong> ·{' '}
                      {cp?.locality ?? 'Hub'} → {shl?.locality ?? claim.shelterId}
                    </p>
                  </div>
                  {(claim.status === 'active' ||
                    claim.status === 'needs_review') && (
                    <div className="item-actions">
                      {claim.status === 'active' && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => handleFlagNeedsReview(claim.claimId)}
                        >
                          <AlertTriangle size={14} />
                          Needs Review
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => handleReleaseClaim(claim.claimId)}
                      >
                        <RotateCcw size={14} />
                        Release
                      </button>
                      <button
                        type="button"
                        className="btn-pine btn-sm"
                        onClick={() => handleCompleteClaim(claim)}
                      >
                        <CheckCircle2 size={14} />
                        Complete
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
