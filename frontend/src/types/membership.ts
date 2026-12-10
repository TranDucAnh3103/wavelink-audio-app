export interface MembershipPackage {
  id: string;
  name: string;
  durationDays: number;
  priceVND: number;
  amount?: number;
  description: string;
  originalCost?: number;
  discount?: string;
  perks?: string[];
  features?: string[];
  ytSyncLimit?: number; // -1 = unlimited, 0 = none, >0 = quota
  isLocked?: boolean;
  isCurrent?: boolean;
  canUpgrade?: boolean;
}

export interface PaymentInfo {
  bankBin?: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  notePrefix?: string;
  provider?: string;
  payosConfigured?: boolean;
  bankReadOnly?: boolean;
}

export interface VIPFeatureCatalogItem {
  key: string;
  label: string;
  description: string;
}

export interface MyMembership {
  userId?: number;
  username?: string;
  role: string;
  membership?: string;
  isVip: boolean;
  vipExpiresAt?: string | null;
  vipActivatedAt?: string | null;
  daysRemaining?: number;
  planId?: string;
  planName?: string;
  features?: string[];
  featureCatalog?: VIPFeatureCatalogItem[];
  ytSyncQuota?: number;
  ytSyncUsed?: number;
  ytSyncRemaining?: number;
  ytSyncUnlimited?: boolean;
  latestOrder?: MembershipOrder | null;
  activePendingOrder?: MembershipOrder | null;
  latestPaidOrder?: MembershipOrder | null;
  paidOrdersCount?: number;
  token?: string;
}

export interface MembershipOrder {
  id?: number;
  orderCode: string;
  payosOrderCode?: number;
  paymentLinkId?: string;
  checkoutUrl?: string;
  qrCode?: string;
  provider?: string;
  bankBin?: string;
  userId?: number;
  packageId: string;
  packageName?: string;
  amount: number;
  priceVND?: number;
  durationDays?: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  transferContent: string;
  qrCodeUrl: string;
  status: string;
  expiresAt?: string;
  remainingSeconds?: number;
  clientExpiresAtMs?: number;
  reused?: boolean;
  deleted?: boolean;
  alreadyPaid?: boolean;
  message?: string;
  paidAt?: string | null;
  createdAt?: string;
  token?: string;
  user?: {
    id: number;
    username: string;
    role: 'ADMIN' | 'VIP' | 'USER' | 'GUEST';
    membership?: string;
    vipExpiresAt?: string | null;
  };
}

export interface MembershipOrdersResponse {
  orders: MembershipOrder[];
  activePendingOrder: MembershipOrder | null;
  paidCount: number;
  token?: string;
  user?: MembershipOrder['user'];
}

export interface CancelOrderResult {
  success: boolean;
  orderCode?: string;
  status?: string;
  deleted?: boolean;
  alreadyPaid?: boolean;
  message?: string;
  token?: string;
  user?: MembershipOrder['user'];
}
