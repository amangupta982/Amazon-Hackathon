import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Zap,
} from 'lucide-react';
import { ApiError } from '../api/mockServer';
import type {
  Bundle,
  Claim,
  CollectionPoint,
  ItemType,
  Shelter,
  ShelterRequest,
} from '../types/api';
import { findNearbyAlternatives, type NearbyAlternative } from '../utils/geo';
import { ConflictToast } from './ConflictToast';
import { DelhiMap } from './DelhiMap';

interface VolunteerViewProps {
  api: ReturnType<typeof import('../api/client').createApiClient>;
}

export function VolunteerView({ api }: VolunteerViewProps) {
  const { collectionPoints, shelters } = useMemo(
    () => api.getReferenceData(),
    [api]
  );

  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [requests, setRequests] = useState<ShelterRequest[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyBundleId, setBusyBundleId] = useState<string | null>(null);
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);

  const [selectedCpId, setSelectedCpId] = useState<string | null>(null);
  const [itemFilter, setItemFilter] = useState<'all' | ItemType>('all');
  const [selectedShelterId, setSelectedShelterId] = useState<string>(
    shelters[0]?.shelterId ?? 'shl-01'
  );
  const [simulateRace, setSimulateRace] = useState(false);

  const [conflictState, setConflictState] = useState<{
    visible: boolean;
    bundleId: string | null;
    alternatives: NearbyAlternative[];
  }>({ visible: false, bundleId: null, alternatives: [] });

  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const cpMap = useMemo(
    () => new Map<string, CollectionPoint>(collectionPoints.map((c) => [c.collectionPointId, c])),
    [collectionPoints]
  );
  const shelterMap = useMemo(
    () => new Map<string, Shelter>(shelters.map((s) => [s.shelterId, s])),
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
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Default to the shelter with the highest urgency open request
  useEffect(() => {
    const criticalReq = requests.find(
      (r) => r.status === 'open' && r.urgency === 'critical'
    );
    if (criticalReq) {
      setSelectedShelterId(criticalReq.shelterId);
    }
  }, [requests]);

  const availableBundles = useMemo(() => {
    return bundles.filter((b) => {
      if (b.status !== 'available') return false;
      if (selectedCpId && b.collectionPointId !== selectedCpId) return false;
      if (
        itemFilter !== 'all' &&
        !b.items.some((i) => i.item === itemFilter)
      ) {
        return false;
      }
      return true;
    });
  }, [bundles, selectedCpId, itemFilter]);

  const activeClaims = useMemo(
    () => claims.filter((c) => c.status === 'active'),
    [claims]
  );

  const matchingOpenRequest = useMemo(() => {
    return requests.find(
      (r) =>
        r.shelterId === selectedShelterId &&
        (r.status === 'open' || r.status === 'in_progress')
    );
  }, [requests, selectedShelterId]);

  async function handleClaim(bundleId: string, forceNoSim = false) {
    setBusyBundleId(bundleId);
    setStatusBanner(null);

    try {
      if (simulateRace && !forceNoSim) {
        api.simulateConcurrentClaim(bundleId);
        setSimulateRace(false);
      }

      const claim = await api.createClaim({
        bundleId,
        shelterId: selectedShelterId,
        requestId: matchingOpenRequest?.requestId ?? null,
      });

      await loadData();
      setConflictState((prev) =>
        prev.visible ? { visible: false, bundleId: null, alternatives: [] } : prev
      );
      const targetShelter = shelterMap.get(claim.shelterId);
      setStatusBanner(
        `Claimed ${bundleId} for ${targetShelter?.name ?? claim.shelterId}.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const fresh = await api.listBundles();
        setBundles(fresh.items);
        const alternatives = findNearbyAlternatives(
          bundleId,
          fresh.items,
          collectionPoints,
          2
        );
        setConflictState({
          visible: true,
          bundleId,
          alternatives,
        });
      }
    } finally {
      setBusyBundleId(null);
    }
  }

  async function handleCompleteDelivery(claim: Claim) {
    setBusyClaimId(claim.claimId);
    try {
      await api.completeDelivery({
        claimId: claim.claimId,
        requestId: claim.requestId ?? null,
        proofNote: 'Handed over at shelter desk',
      });
      await loadData();
      setStatusBanner(`Delivery completed for ${claim.bundleId}! Thank you.`);
    } finally {
      setBusyClaimId(null);
    }
  }

  async function handleReleaseClaim(claimId: string) {
    setBusyClaimId(claimId);
    try {
      await api.releaseClaim(claimId);
      await loadData();
      setStatusBanner(`Claim ${claimId} released back to available pool.`);
    } finally {
      setBusyClaimId(null);
    }
  }

  return (
    <div className="role-view">
      <ConflictToast
        visible={conflictState.visible}
        conflictedBundleId={conflictState.bundleId}
        alternatives={conflictState.alternatives}
        onClaimAlternative={(altId) => handleClaim(altId, true)}
        onDismiss={() =>
          setConflictState({ visible: false, bundleId: null, alternatives: [] })
        }
      />

      {statusBanner && (
        <div className="success-banner">
          <CheckCircle2 size={16} />
          <span>{statusBanner}</span>
        </div>
      )}

      <DelhiMap
        collectionPoints={collectionPoints}
        shelters={shelters}
        bundles={bundles}
        requests={requests}
        claims={activeClaims}
        selectedCpId={selectedCpId}
        selectedShelterId={selectedShelterId}
        onSelectCp={setSelectedCpId}
        onSelectShelter={setSelectedShelterId}
      />

      {activeClaims.length > 0 && (
        <section className="section-card">
          <div className="section-head">
            <h3>Your Active Runs ({activeClaims.length})</h3>
            <span className="pill pill-amber">In Transit</span>
          </div>
          <div className="card-list">
            {activeClaims.map((claim) => {
              const bundle = bundles.find((b) => b.bundleId === claim.bundleId);
              const cp = bundle ? cpMap.get(bundle.collectionPointId) : undefined;
              const shl = shelterMap.get(claim.shelterId);
              const isBusy = busyClaimId === claim.claimId;

              return (
                <div key={claim.claimId} className="item-card active-run-card">
                  <div className="item-card-main">
                    <div className="item-title-row">
                      <strong>{claim.bundleId}</strong>
                      <span className="pill pill-amber">
                        {bundle?.qty ?? '?'} items
                      </span>
                    </div>
                    <p className="muted-sm">
                      Pickup: <strong>{cp?.name ?? 'Hub'}</strong> → Drop:{' '}
                      <strong>{shl?.name ?? claim.shelterId}</strong>
                    </p>
                  </div>
                  <div className="item-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={isBusy}
                      onClick={() => handleReleaseClaim(claim.claimId)}
                    >
                      <RotateCcw size={14} />
                      Release
                    </button>
                    <button
                      type="button"
                      className="btn-pine btn-sm"
                      disabled={isBusy}
                      onClick={() => handleCompleteDelivery(claim)}
                    >
                      <CheckCircle2 size={14} />
                      Deliver
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="section-card">
        <div className="section-head">
          <div>
            <h3>Available Bundles ({availableBundles.length})</h3>
            <p className="muted-sm">
              Choose a destination shelter, then claim a bundle to pick up
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={loadData}
            disabled={loading}
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>

        <div className="controls-bar">
          <label className="inline-select">
            <span>Deliver to shelter</span>
            <select
              value={selectedShelterId}
              onChange={(e) => setSelectedShelterId(e.target.value)}
            >
              {shelters.map((s) => {
                const openReq = requests.find(
                  (r) =>
                    r.shelterId === s.shelterId &&
                    (r.status === 'open' || r.status === 'in_progress')
                );
                return (
                  <option key={s.shelterId} value={s.shelterId}>
                    {s.name}
                    {openReq ? ` (${openReq.urgency.toUpperCase()} need)` : ''}
                  </option>
                );
              })}
            </select>
          </label>

          <div className="filter-pills">
            {(['all', 'blanket', 'jacket'] as const).map((type) => (
              <button
                key={type}
                type="button"
                className={`chip ${itemFilter === type ? 'chip-active' : ''}`}
                onClick={() => setItemFilter(type)}
              >
                {type === 'all'
                  ? 'All items'
                  : type === 'blanket'
                    ? 'Blankets'
                    : 'Jackets'}
              </button>
            ))}
          </div>
        </div>

        <div className="conflict-sim-bar">
          <label className="sim-toggle">
            <input
              type="checkbox"
              checked={simulateRace}
              onChange={(e) => setSimulateRace(e.target.checked)}
            />
            <Zap size={14} />
            <span>
              Simulate race condition on next claim (tests 409 conflict toast)
            </span>
          </label>
        </div>

        {loading ? (
          <p className="muted-sm">Loading bundles…</p>
        ) : availableBundles.length === 0 ? (
          <div className="empty-state">
            <Sparkles size={20} />
            <p>No available bundles match this filter right now.</p>
          </div>
        ) : (
          <div className="card-list">
            {availableBundles.map((bundle) => {
              const cp = cpMap.get(bundle.collectionPointId);
              const isBusy = busyBundleId === bundle.bundleId;
              return (
                <div key={bundle.bundleId} className="item-card">
                  <div className="item-card-main">
                    <div className="item-title-row">
                      <span className="bundle-id">
                        <Package size={15} />
                        <strong>{bundle.bundleId}</strong>
                      </span>
                      <span className="pill pill-warm">{bundle.qty} pcs</span>
                    </div>
                    <div className="bundle-items-row">
                      {bundle.items.map((it) => (
                        <span key={it.item} className="item-tag">
                          {it.qty} {it.item}
                          {it.qty > 1 ? 's' : ''}
                        </span>
                      ))}
                    </div>
                    <p className="muted-sm">
                      <MapPin size={12} /> {cp?.name ?? bundle.collectionPointId} ·{' '}
                      {cp?.openHours}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={isBusy}
                    onClick={() => handleClaim(bundle.bundleId)}
                  >
                    {isBusy ? 'Claiming…' : 'Claim'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
