import type {
  Bundle,
  BundleStatus,
  Claim,
  CompleteDeliveryRequest,
  CreateClaimRequest,
  CreateShelterRequest,
  DeliveryReceipt,
  RequestStatus,
  ShelterRequest,
  UpdateShelterRequest,
  Urgency,
} from '../types/api';
import { ApiError, mockServer, type AuthContextPayload } from './mockServer';
import {
  parseHinglishMessage,
  type ParsedShelterMessage,
} from '../utils/hinglishParser';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL as string | undefined;
const USE_MOCK_API =
  import.meta.env.VITE_USE_MOCK_API !== 'false' || !API_BASE_URL;

async function httpRequest<T>(
  path: string,
  token: string | null,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers ?? {}),
    },
  });

  if (!res.ok) {
    const body = await res
      .json()
      .catch(() => ({ code: 'HTTP_ERROR', message: res.statusText }));
    throw new ApiError(res.status, body);
  }
  return res.json() as Promise<T>;
}

export function createApiClient(auth: AuthContextPayload, idToken: string | null) {
  return {
    isMock: USE_MOCK_API,

    getReferenceData() {
      return mockServer.getReferenceData();
    },

    simulateConcurrentClaim(bundleId: string) {
      return mockServer.simulateConcurrentClaim(bundleId);
    },

    resetMockData() {
      mockServer.reset();
    },

    async listBundles(params?: {
      status?: BundleStatus;
      collectionPointId?: string;
    }): Promise<{ items: Bundle[] }> {
      if (USE_MOCK_API) {
        return mockServer.listBundles(auth, params);
      }
      const query = new URLSearchParams();
      if (params?.status) query.set('status', params.status);
      if (params?.collectionPointId) {
        query.set('collectionPointId', params.collectionPointId);
      }
      const qs = query.toString();
      return httpRequest(`/bundles${qs ? `?${qs}` : ''}`, idToken);
    },

    async listClaims(): Promise<{ items: Claim[] }> {
      if (USE_MOCK_API) {
        return mockServer.listClaims(auth);
      }
      return httpRequest('/claims', idToken);
    },

    async createClaim(body: CreateClaimRequest): Promise<Claim> {
      if (USE_MOCK_API) {
        return mockServer.createClaim(auth, body);
      }
      return httpRequest('/claims', idToken, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    async releaseClaim(claimId: string): Promise<Claim> {
      if (USE_MOCK_API) {
        return mockServer.releaseClaim(auth, claimId);
      }
      return httpRequest(`/claims/${encodeURIComponent(claimId)}`, idToken, {
        method: 'DELETE',
      });
    },

    async flagClaimNeedsReview(
      claimId: string,
      reason?: string
    ): Promise<Claim> {
      if (USE_MOCK_API) {
        return mockServer.flagClaimNeedsReview(auth, claimId, reason);
      }
      return httpRequest(`/claims/${encodeURIComponent(claimId)}/review`, idToken, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
    },

    async parseShelterMessage(message: string): Promise<ParsedShelterMessage> {
      if (USE_MOCK_API) {
        return parseHinglishMessage(message);
      }
      try {
        return await httpRequest<ParsedShelterMessage>('/requests/parse', idToken, {
          method: 'POST',
          body: JSON.stringify({ message }),
        });
      } catch {
        return parseHinglishMessage(message);
      }
    },

    async listRequests(params?: {
      status?: RequestStatus;
      shelterId?: string;
      urgency?: Urgency;
    }): Promise<{ items: ShelterRequest[] }> {
      if (USE_MOCK_API) {
        return mockServer.listRequests(auth, params);
      }
      const query = new URLSearchParams();
      if (params?.status) query.set('status', params.status);
      if (params?.shelterId) query.set('shelterId', params.shelterId);
      if (params?.urgency) query.set('urgency', params.urgency);
      const qs = query.toString();
      return httpRequest(`/requests${qs ? `?${qs}` : ''}`, idToken);
    },

    async createRequest(body: CreateShelterRequest): Promise<ShelterRequest> {
      if (USE_MOCK_API) {
        return mockServer.createRequest(auth, body);
      }
      return httpRequest('/requests', idToken, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    async updateRequest(
      requestId: string,
      body: UpdateShelterRequest
    ): Promise<ShelterRequest> {
      if (USE_MOCK_API) {
        return mockServer.updateRequest(auth, requestId, body);
      }
      return httpRequest(
        `/requests/${encodeURIComponent(requestId)}`,
        idToken,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        }
      );
    },

    async completeDelivery(
      body: CompleteDeliveryRequest
    ): Promise<DeliveryReceipt> {
      if (USE_MOCK_API) {
        return mockServer.completeDelivery(auth, body);
      }
      return httpRequest('/deliveries', idToken, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
  };
}
