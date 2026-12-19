import seedJson from '../data/seed-data.json';
import { notifyRealtimeChange } from '../services/realtimeSync';
import type {
  Bundle,
  BundleStatus,
  Claim,
  CognitoRole,
  CollectionPoint,
  CompleteDeliveryRequest,
  CreateClaimRequest,
  CreateShelterRequest,
  DeliveryReceipt,
  ErrorResponse,
  RequestStatus,
  SeedDataset,
  Shelter,
  ShelterRequest,
  UpdateShelterRequest,
  Urgency,
} from '../types/api';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, body: ErrorResponse) {
    super(body.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code;
  }
}

export interface AuthContextPayload {
  userId: string;
  role: CognitoRole;
  shelterId?: string;
}

const seed = seedJson as SeedDataset;

function cloneSeed() {
  return {
    collectionPoints: structuredClone(seed.collectionPoints) as CollectionPoint[],
    shelters: structuredClone(seed.shelters) as Shelter[],
    bundles: structuredClone(seed.bundles) as Bundle[],
    shelterRequests: structuredClone(seed.shelterRequests) as ShelterRequest[],
    claims: structuredClone(seed.claims) as Claim[],
  };
}

let db = cloneSeed();
let nextClaimSeq = db.claims.length + 1;
let nextRequestSeq = db.shelterRequests.length + 1;

const delay = (ms = 160) => new Promise((resolve) => setTimeout(resolve, ms));

function requireRole(auth: AuthContextPayload, allowed: CognitoRole[]) {
  if (!allowed.includes(auth.role)) {
    throw new ApiError(403, {
      code: 'FORBIDDEN',
      message: `Role '${auth.role}' lacks permission for this action.`,
    });
  }
}

export const mockServer = {
  reset() {
    db = cloneSeed();
    nextClaimSeq = db.claims.length + 1;
    nextRequestSeq = db.shelterRequests.length + 1;
  },

  getReferenceData() {
    return {
      collectionPoints: db.collectionPoints,
      shelters: db.shelters,
    };
  },

  /**
   * Simulates another volunteer claiming an available bundle right before
   * the current user's request arrives, enabling instant testing of 409 conflicts.
   */
  simulateConcurrentClaim(bundleId: string): Claim | null {
    const bundle = db.bundles.find((b) => b.bundleId === bundleId);
    if (!bundle || bundle.status !== 'available') return null;

    const now = new Date().toISOString();
    const claimId = `clm-${String(nextClaimSeq++).padStart(3, '0')}`;
    const rivalClaim: Claim = {
      claimId,
      bundleId,
      volunteerId: 'vol-rival-99',
      shelterId: 'shl-01',
      requestId: null,
      status: 'active',
      claimedAt: now,
      releasedAt: null,
      completedAt: null,
    };

    bundle.status = 'claimed';
    bundle.activeClaimId = claimId;
    bundle.updatedAt = now;
    db.claims.unshift(rivalClaim);
    return rivalClaim;
  },

  async listBundles(
    _auth: AuthContextPayload,
    params?: { status?: BundleStatus; collectionPointId?: string }
  ): Promise<{ items: Bundle[] }> {
    await delay();
    let items = [...db.bundles];
    if (params?.status) {
      items = items.filter((b) => b.status === params.status);
    }
    if (params?.collectionPointId) {
      items = items.filter(
        (b) => b.collectionPointId === params.collectionPointId
      );
    }
    return { items };
  },

  async listClaims(auth: AuthContextPayload): Promise<{ items: Claim[] }> {
    await delay(100);
    if (auth.role === 'volunteer') {
      return {
        items: db.claims.filter((c) => c.volunteerId === auth.userId),
      };
    }
    if (auth.role === 'shelter' && auth.shelterId) {
      return {
        items: db.claims.filter((c) => c.shelterId === auth.shelterId),
      };
    }
    return { items: [...db.claims] };
  },

  async createClaim(
    auth: AuthContextPayload,
    body: CreateClaimRequest
  ): Promise<Claim> {
    await delay(200);
    requireRole(auth, ['volunteer', 'coordinator']);

    if (!body.bundleId || !body.shelterId) {
      throw new ApiError(400, {
        code: 'BAD_REQUEST',
        message: 'bundleId and shelterId are required.',
      });
    }

    const bundle = db.bundles.find((b) => b.bundleId === body.bundleId);
    if (!bundle) {
      throw new ApiError(404, {
        code: 'NOT_FOUND',
        message: `Bundle ${body.bundleId} not found.`,
      });
    }

    if (bundle.status !== 'available') {
      throw new ApiError(409, {
        code: 'CONFLICT',
        message: `Bundle ${bundle.bundleId} is already ${bundle.status}`,
      });
    }

    const now = new Date().toISOString();
    const claimId = `clm-${String(nextClaimSeq++).padStart(3, '0')}`;
    const volunteerId =
      auth.role === 'coordinator' && body.volunteerId
        ? body.volunteerId
        : auth.userId;

    const activeCount = db.claims.filter(
      (c) => c.volunteerId === volunteerId && c.status === 'active'
    ).length;
    if (activeCount >= 2) {
      throw new ApiError(409, {
        code: 'CLAIM_LIMIT_EXCEEDED',
        message: `Volunteer '${volunteerId}' already holds the maximum of 2 active claims.`,
      });
    }

    const claim: Claim = {
      claimId,
      bundleId: bundle.bundleId,
      volunteerId,
      shelterId: body.shelterId,
      requestId: body.requestId ?? null,
      status: 'active',
      claimedAt: now,
      releasedAt: null,
      completedAt: null,
    };

    bundle.status = 'claimed';
    bundle.activeClaimId = claimId;
    bundle.updatedAt = now;
    db.claims.unshift(claim);

    if (body.requestId) {
      const req = db.shelterRequests.find((r) => r.requestId === body.requestId);
      if (req && req.status === 'open') {
        req.status = 'in_progress';
        req.updatedAt = now;
      }
    }

    return claim;
  },

  async releaseClaim(
    auth: AuthContextPayload,
    claimId: string
  ): Promise<Claim> {
    await delay(180);
    requireRole(auth, ['volunteer', 'coordinator']);

    const claim = db.claims.find((c) => c.claimId === claimId);
    if (!claim) {
      throw new ApiError(404, {
        code: 'NOT_FOUND',
        message: `Claim ${claimId} not found.`,
      });
    }

    if (auth.role === 'volunteer' && claim.volunteerId !== auth.userId) {
      throw new ApiError(403, {
        code: 'FORBIDDEN',
        message: 'Volunteers may only release their own claims.',
      });
    }

    if (claim.status !== 'active' && claim.status !== 'needs_review') {
      throw new ApiError(409, {
        code: 'CONFLICT',
        message: `Claim ${claimId} is not active (status: ${claim.status}).`,
      });
    }

    const now = new Date().toISOString();
    claim.status = 'released';
    claim.releasedAt = now;

    const bundle = db.bundles.find((b) => b.bundleId === claim.bundleId);
    if (bundle) {
      bundle.status = 'available';
      bundle.activeClaimId = null;
      bundle.updatedAt = now;
    }

    notifyRealtimeChange('claim_released');
    return claim;
  },

  async flagClaimNeedsReview(
    auth: AuthContextPayload,
    claimId: string,
    reason?: string
  ): Promise<Claim> {
    await delay(140);
    requireRole(auth, ['coordinator']);

    const claim = db.claims.find((c) => c.claimId === claimId);
    if (!claim) {
      throw new ApiError(404, {
        code: 'NOT_FOUND',
        message: `Claim ${claimId} not found.`,
      });
    }

    if (claim.status !== 'active' && claim.status !== 'needs_review') {
      throw new ApiError(409, {
        code: 'CONFLICT',
        message: `Only active claims can be flagged for review.`,
      });
    }

    claim.status = 'needs_review';
    claim.reviewReason =
      reason?.trim() || 'Coordinator requested pickup/quantity verification';
    notifyRealtimeChange('claim_needs_review');
    return claim;
  },

  async listRequests(
    _auth: AuthContextPayload,
    params?: { status?: RequestStatus; shelterId?: string; urgency?: Urgency }
  ): Promise<{ items: ShelterRequest[] }> {
    await delay();
    let items = [...db.shelterRequests];
    if (params?.status) {
      items = items.filter((r) => r.status === params.status);
    }
    if (params?.shelterId) {
      items = items.filter((r) => r.shelterId === params.shelterId);
    }
    if (params?.urgency) {
      items = items.filter((r) => r.urgency === params.urgency);
    }
    return { items };
  },

  async createRequest(
    auth: AuthContextPayload,
    body: CreateShelterRequest
  ): Promise<ShelterRequest> {
    await delay(180);
    requireRole(auth, ['shelter', 'coordinator']);

    if (
      auth.role === 'shelter' &&
      auth.shelterId &&
      body.shelterId !== auth.shelterId
    ) {
      throw new ApiError(403, {
        code: 'FORBIDDEN',
        message: 'Shelter users may only create requests for their assigned shelter.',
      });
    }

    if (!body.shelterId || !body.item || !body.qty || body.qty < 1) {
      throw new ApiError(400, {
        code: 'BAD_REQUEST',
        message: 'Valid shelterId, item, and qty >= 1 are required.',
      });
    }

    const now = new Date().toISOString();
    const request: ShelterRequest = {
      requestId: `req-${String(nextRequestSeq++).padStart(3, '0')}`,
      shelterId: body.shelterId,
      item: body.item,
      qty: body.qty,
      urgency: body.urgency,
      status: 'open',
      notes: body.notes?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };

    db.shelterRequests.unshift(request);
    return request;
  },

  async updateRequest(
    auth: AuthContextPayload,
    requestId: string,
    body: UpdateShelterRequest
  ): Promise<ShelterRequest> {
    await delay(160);
    requireRole(auth, ['shelter', 'coordinator']);

    const req = db.shelterRequests.find((r) => r.requestId === requestId);
    if (!req) {
      throw new ApiError(404, {
        code: 'NOT_FOUND',
        message: `Request ${requestId} not found.`,
      });
    }

    if (
      auth.role === 'shelter' &&
      auth.shelterId &&
      req.shelterId !== auth.shelterId
    ) {
      throw new ApiError(403, {
        code: 'FORBIDDEN',
        message: 'Shelter users may only update their own shelter requests.',
      });
    }

    if (body.qty !== undefined) {
      if (body.qty < 1) {
        throw new ApiError(400, {
          code: 'BAD_REQUEST',
          message: 'qty must be >= 1.',
        });
      }
      req.qty = body.qty;
    }
    if (body.urgency !== undefined) req.urgency = body.urgency;
    if (body.status !== undefined) req.status = body.status;
    if (body.notes !== undefined) req.notes = body.notes.trim() || undefined;
    req.updatedAt = new Date().toISOString();

    return req;
  },

  async completeDelivery(
    auth: AuthContextPayload,
    body: CompleteDeliveryRequest
  ): Promise<DeliveryReceipt> {
    await delay(200);
    requireRole(auth, ['volunteer', 'shelter', 'coordinator']);

    const claim = db.claims.find((c) => c.claimId === body.claimId);
    if (!claim) {
      throw new ApiError(404, {
        code: 'NOT_FOUND',
        message: `Claim ${body.claimId} not found.`,
      });
    }

    if (auth.role === 'volunteer' && claim.volunteerId !== auth.userId) {
      throw new ApiError(403, {
        code: 'FORBIDDEN',
        message: 'Volunteers may only complete their own claims.',
      });
    }
    if (
      auth.role === 'shelter' &&
      auth.shelterId &&
      claim.shelterId !== auth.shelterId
    ) {
      throw new ApiError(403, {
        code: 'FORBIDDEN',
        message: 'Shelters may only confirm deliveries to their own shelter.',
      });
    }

    if (claim.status !== 'active' && claim.status !== 'needs_review') {
      throw new ApiError(409, {
        code: 'CONFLICT',
        message: `Claim ${claim.claimId} is not in active state.`,
      });
    }

    const now = new Date().toISOString();
    claim.status = 'completed';
    claim.completedAt = now;

    const bundle = db.bundles.find((b) => b.bundleId === claim.bundleId);
    if (bundle) {
      bundle.status = 'delivered';
      bundle.activeClaimId = null;
      bundle.updatedAt = now;
    }

    const targetReqId = body.requestId ?? claim.requestId;
    if (targetReqId) {
      const req = db.shelterRequests.find((r) => r.requestId === targetReqId);
      if (req && req.status !== 'cancelled') {
        req.status = 'fulfilled';
        req.updatedAt = now;
      }
    }

    notifyRealtimeChange('delivery_completed');
    return {
      claimId: claim.claimId,
      bundleId: claim.bundleId,
      shelterId: claim.shelterId,
      requestId: targetReqId ?? null,
      status: 'delivered',
      completedAt: now,
    };
  },
};
