import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Home, Plus, Save, Sparkles } from 'lucide-react';
import { ApiError } from '../api/mockServer';
import type {
  Claim,
  ItemType,
  RequestStatus,
  ShelterRequest,
  Urgency,
} from '../types/api';

interface ShelterViewProps {
  api: ReturnType<typeof import('../api/client').createApiClient>;
  shelterId: string;
}

export function ShelterView({ api, shelterId }: ShelterViewProps) {
  const { shelters } = useMemo(() => api.getReferenceData(), [api]);
  const shelter = shelters.find((s) => s.shelterId === shelterId) ?? shelters[0];

  const [requests, setRequests] = useState<ShelterRequest[]>([]);
  const [incomingClaims, setIncomingClaims] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [smsText, setSmsText] = useState('');
  const [parsingSms, setParsingSms] = useState(false);

  const getErrorMessage = (err: unknown, fallback: string): string => {
    if (err instanceof ApiError) return err.message || fallback;
    if (err instanceof Error && err.message) return err.message;
    return fallback;
  };

  // Create form state
  const [item, setItem] = useState<ItemType>('blanket');
  const [qty, setQty] = useState<number>(20);
  const [urgency, setUrgency] = useState<Urgency>('high');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editQty, setEditQty] = useState<number>(10);
  const [editUrgency, setEditUrgency] = useState<Urgency>('medium');
  const [editStatus, setEditStatus] = useState<RequestStatus>('open');
  const [editNotes, setEditNotes] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [reqRes, claimRes] = await Promise.all([
        api.listRequests({ shelterId }),
        api.listClaims(),
      ]);
      setRequests(reqRes.items);
      setIncomingClaims(
        claimRes.items.filter(
          (c) => c.shelterId === shelterId && c.status === 'active'
        )
      );
    } catch (err) {
      setErrorBanner(getErrorMessage(err, 'Failed to load shelter requests.'));
    } finally {
      setLoading(false);
    }
  }, [api, shelterId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleParseHinglish() {
    if (!smsText.trim()) return;
    setParsingSms(true);
    setErrorBanner(null);
    try {
      const parsed = await api.parseShelterMessage(smsText);
      setItem(parsed.item);
      setQty(parsed.qty);
      setUrgency(parsed.urgency);
      setNotes(parsed.notes);
      setBanner(
        parsed.needsManualReview
          ? `Parsed with low confidence (${Math.round(parsed.confidence * 100)}%) — please review fields before submitting.`
          : `Auto-filled ${parsed.qty} ${parsed.item}s (${parsed.urgency}) via Hinglish AI parser.`
      );
    } catch (err) {
      setErrorBanner(getErrorMessage(err, 'Failed to parse message.'));
    } finally {
      setParsingSms(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setBanner(null);
    setErrorBanner(null);
    try {
      const created = await api.createRequest({
        shelterId,
        item,
        qty: Math.max(1, qty),
        urgency,
        notes,
      });
      setNotes('');
      setSmsText('');
      await loadData();
      setBanner(`Created request ${created.requestId} for ${created.qty} ${created.item}s.`);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, 'Failed to create supply request.'));
    } finally {
      setSubmitting(false);
    }
  }

  function startEdit(req: ShelterRequest) {
    setEditingId(req.requestId);
    setEditQty(req.qty);
    setEditUrgency(req.urgency);
    setEditStatus(req.status);
    setEditNotes(req.notes ?? '');
  }

  async function handleSaveEdit(requestId: string) {
    setBanner(null);
    setErrorBanner(null);
    try {
      await api.updateRequest(requestId, {
        qty: Math.max(1, editQty),
        urgency: editUrgency,
        status: editStatus,
        notes: editNotes,
      });
      setEditingId(null);
      await loadData();
      setBanner(`Updated request ${requestId}.`);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, `Failed to update request ${requestId}.`));
    }
  }

  async function handleConfirmDelivery(claimId: string, requestId?: string | null) {
    setBanner(null);
    setErrorBanner(null);
    try {
      await api.completeDelivery({
        claimId,
        requestId: requestId ?? null,
        proofNote: `Confirmed by ${shelter?.name ?? shelterId}`,
      });
      await loadData();
      setBanner(`Confirmed receipt for claim ${claimId}.`);
    } catch (err) {
      setErrorBanner(getErrorMessage(err, `Failed to confirm receipt for ${claimId}.`));
    }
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

      <section className="section-card shelter-hero">
        <div className="shelter-hero-row">
          <div className="shelter-icon">
            <Home size={20} />
          </div>
          <div>
            <h2>{shelter?.name ?? shelterId}</h2>
            <p className="muted-sm">
              {shelter?.address} · Capacity: {shelter?.capacity ?? '—'} beds
            </p>
          </div>
        </div>
      </section>

      {incomingClaims.length > 0 && (
        <section className="section-card">
          <div className="section-head">
            <h3>Incoming Volunteer Deliveries ({incomingClaims.length})</h3>
            <span className="pill pill-amber">En Route</span>
          </div>
          <div className="card-list">
            {incomingClaims.map((claim) => (
              <div key={claim.claimId} className="item-card">
                <div className="item-card-main">
                  <strong>Bundle {claim.bundleId}</strong>
                  <p className="muted-sm">
                    Volunteer: {claim.volunteerId} · Claim {claim.claimId}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-pine btn-sm"
                  onClick={() =>
                    handleConfirmDelivery(claim.claimId, claim.requestId)
                  }
                >
                  <CheckCircle2 size={14} />
                  Confirm Receipt
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="section-card">
        <div className="section-head">
          <h3>Create Supply Request</h3>
        </div>
        <div className="hinglish-box">
          <span className="muted-sm">
            Quick Hinglish / SMS Paste (Bedrock AI): e.g.{' '}
            <em>&ldquo;Aaj raat 30 kambal turant chahiye&rdquo;</em>
          </span>
          <div className="hinglish-row">
            <input
              type="text"
              placeholder="Paste WhatsApp or SMS message in English/Hinglish…"
              value={smsText}
              onChange={(e) => setSmsText(e.target.value)}
            />
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={parsingSms || !smsText.trim()}
              onClick={handleParseHinglish}
            >
              <Sparkles size={14} />
              <span>{parsingSms ? 'Parsing…' : 'Auto-fill'}</span>
            </button>
          </div>
        </div>
        <form className="request-form" onSubmit={handleCreate}>
          <div className="form-grid">
            <label className="field">
              <span>Item Type</span>
              <select
                value={item}
                onChange={(e) => setItem(e.target.value as ItemType)}
              >
                <option value="blanket">Blanket</option>
                <option value="jacket">Jacket</option>
              </select>
            </label>

            <label className="field">
              <span>Quantity</span>
              <input
                type="number"
                min={1}
                max={500}
                value={qty}
                onChange={(e) => setQty(Number(e.target.value))}
                required
              />
            </label>

            <label className="field">
              <span>Urgency</span>
              <select
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as Urgency)}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </label>
          </div>

          <label className="field">
            <span>Notes (optional)</span>
            <input
              type="text"
              maxLength={500}
              placeholder="e.g., Cold wave alert; extra occupancy tonight"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <button type="submit" className="btn-primary" disabled={submitting}>
            <Plus size={16} />
            <span>{submitting ? 'Submitting…' : 'Post Request'}</span>
          </button>
        </form>
      </section>

      <section className="section-card">
        <div className="section-head">
          <h3>Shelter Requests ({requests.length})</h3>
        </div>

        {loading ? (
          <p className="muted-sm">Loading requests…</p>
        ) : requests.length === 0 ? (
          <p className="muted-sm">No requests posted yet for this shelter.</p>
        ) : (
          <div className="card-list">
            {requests.map((req) => {
              const isEditing = editingId === req.requestId;
              return (
                <div key={req.requestId} className="item-card request-card">
                  {isEditing ? (
                    <div className="edit-box">
                      <div className="form-grid">
                        <label className="field">
                          <span>Qty</span>
                          <input
                            type="number"
                            min={1}
                            value={editQty}
                            onChange={(e) => setEditQty(Number(e.target.value))}
                          />
                        </label>
                        <label className="field">
                          <span>Urgency</span>
                          <select
                            value={editUrgency}
                            onChange={(e) =>
                              setEditUrgency(e.target.value as Urgency)
                            }
                          >
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                            <option value="critical">Critical</option>
                          </select>
                        </label>
                        <label className="field">
                          <span>Status</span>
                          <select
                            value={editStatus}
                            onChange={(e) =>
                              setEditStatus(e.target.value as RequestStatus)
                            }
                          >
                            <option value="open">Open</option>
                            <option value="in_progress">In Progress</option>
                            <option value="fulfilled">Fulfilled</option>
                            <option value="cancelled">Cancelled</option>
                          </select>
                        </label>
                      </div>
                      <label className="field">
                        <span>Notes</span>
                        <input
                          type="text"
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                        />
                      </label>
                      <div className="item-actions">
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          onClick={() => handleSaveEdit(req.requestId)}
                        >
                          <Save size={14} />
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="item-card-main">
                        <div className="item-title-row">
                          <strong>
                            {req.qty} {req.item}s
                          </strong>
                          <span className={`pill urgency-${req.urgency}`}>
                            {req.urgency}
                          </span>
                          <span className={`pill status-${req.status}`}>
                            {req.status.replace('_', ' ')}
                          </span>
                        </div>
                        {req.notes && <p className="muted-sm">{req.notes}</p>}
                        <p className="muted-xs">ID: {req.requestId}</p>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => startEdit(req)}
                      >
                        Update
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
