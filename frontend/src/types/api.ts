export type ItemType = 'blanket' | 'jacket';
export type BundleStatus = 'available' | 'claimed' | 'delivered';
export type Urgency = 'low' | 'medium' | 'high' | 'critical';
export type RequestStatus = 'open' | 'in_progress' | 'fulfilled' | 'cancelled';
export type ClaimStatus = 'active' | 'needs_review' | 'released' | 'completed';
export type CognitoRole = 'volunteer' | 'shelter' | 'coordinator';

export interface BundleItem {
  item: ItemType;
  qty: number;
}

export interface Bundle {
  bundleId: string;
  collectionPointId: string;
  items: BundleItem[];
  qty: number;
  status: BundleStatus;
  activeClaimId: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface CreateClaimRequest {
  bundleId: string;
  shelterId: string;
  requestId?: string | null;
  volunteerId?: string;
}

export interface Claim {
  claimId: string;
  bundleId: string;
  volunteerId: string;
  shelterId: string;
  requestId?: string | null;
  status: ClaimStatus;
  reviewReason?: string | null;
  claimedAt: string;
  releasedAt?: string | null;
  completedAt?: string | null;
}

export interface CreateShelterRequest {
  shelterId: string;
  item: ItemType;
  qty: number;
  urgency: Urgency;
  notes?: string;
}

export interface UpdateShelterRequest {
  qty?: number;
  urgency?: Urgency;
  status?: RequestStatus;
  notes?: string;
}

export interface ShelterRequest {
  requestId: string;
  shelterId: string;
  item: ItemType;
  qty: number;
  urgency: Urgency;
  status: RequestStatus;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CompleteDeliveryRequest {
  claimId: string;
  requestId?: string | null;
  proofNote?: string;
}

export interface DeliveryReceipt {
  claimId: string;
  bundleId: string;
  shelterId: string;
  requestId?: string | null;
  status: 'delivered';
  completedAt: string;
}

export interface ErrorResponse {
  code: string;
  message: string;
}

export interface CollectionPoint {
  collectionPointId: string;
  name: string;
  locality: string;
  address: string;
  lat: number;
  lng: number;
  contactPhone: string;
  openHours: string;
}

export interface Shelter {
  shelterId: string;
  name: string;
  locality: string;
  address: string;
  lat: number;
  lng: number;
  capacity: number;
  contactName: string;
  contactPhone: string;
}

export interface SeedDataset {
  metadata: {
    city: string;
    theme: string;
    generatedAt: string;
  };
  collectionPoints: CollectionPoint[];
  shelters: Shelter[];
  bundles: Bundle[];
  shelterRequests: ShelterRequest[];
  claims: Claim[];
}
