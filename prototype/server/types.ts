export type RoleCode = 'SYSTEM_ADMIN' | 'CONNECTOR_OPERATOR' | 'AUDITOR_VIEWER';

export const ROLE_LABELS: Record<RoleCode, string> = {
  SYSTEM_ADMIN: 'Quản trị hệ thống (PCNTT)',
  CONNECTOR_OPERATOR: 'Vận hành Connector & Đồng bộ',
  AUDITOR_VIEWER: 'Giám sát & Đối chiếu Log (Chỉ đọc)',
};

export type Sentiment = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type Priority = 'P1' | 'P2' | 'P3' | 'P4';
export type GbpStarRating =
  | 'STAR_RATING_UNSPECIFIED'
  | 'ONE'
  | 'TWO'
  | 'THREE'
  | 'FOUR'
  | 'FIVE';

export type GoogleReviewState = 'ACTIVE' | 'EDITED_BY_CUSTOMER' | 'MISSING_ON_GOOGLE';
export type GoogleReplyState = 'NO_REPLY' | 'REPLIED_EXTERNALLY';

export interface User {
  id: string;
  employeeCode: string;
  email: string;
  fullName: string;
  department: string;
  authProvider: 'LOCAL' | 'A25_HUB_SSO' | 'GOOGLE_WORKSPACE';
  isActive: boolean;
  roles: RoleCode[];
  lastLoginAt: string | null;
  createdAt: string;
}

/**
 * BA Mục 5.1 — Danh mục chi nhánh A25 (bao gồm tọa độ đối chiếu & Hub Branch ID)
 */
export interface Hotel {
  id: string;
  hotelCode: string; // Mã chi nhánh A25 (khóa mapping nội bộ)
  name: string;
  region: string;
  address: string;
  latitude: number | null; // Tọa độ vĩ độ đối chiếu Google Maps
  longitude: number | null; // Tọa độ kinh độ đối chiếu Google Maps
  hubHotelId: string | null; // Hub Branch ID bên A25 Hotel Hub
  status: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';
  createdAt: string;
}

/**
 * BA Mục 3.1, 3.2, Phụ lục 1C — Hỗ trợ ĐA TÀI KHOẢN Google Business Profile (OAuth 2.0)
 * dùng chung 1 Google Cloud Project của A25
 */
export interface GoogleConnection {
  id: string;
  label: string;
  googleAccountEmail: string;
  googleAccountId: string | null;
  oauthSecretRef: string;
  scopes: string;
  status: 'ACTIVE' | 'TOKEN_EXPIRED' | 'REVOKED' | 'DISCONNECTED';
  hasRefreshToken?: boolean;
  tokenExpiresAt?: string | null;
  lastTokenRefreshAt: string | null;
  createdAt: string;
}

export type GoogleAccountRole = 'PRIMARY_OWNER' | 'OWNER' | 'MANAGER' | 'UNKNOWN';

export interface GoogleLocation {
  id: string;
  hotelId: string | null;
  googleConnectionId: string;
  googleAccountId: string;
  googleAccountRole: GoogleAccountRole; // BA Mục 3.1, Phụ lục 1C: vai trò quản lý hồ sơ
  googleLocationId: string;
  locationResourceName: string; // accounts/{accountId}/locations/{locationId}
  googleTitle: string;
  googleStoreCode: string | null;
  googlePlaceId: string | null;
  mapsUri: string | null;
  connectionStatus: 'CONNECTED' | 'UNVERIFIED' | 'AUTH_ERROR' | 'DISCONNECTED';
  totalReviewCount: number;
  averageRating: number | null;
  lastSyncedAt: string | null;
  lastSyncWatermark: string | null;
}

export interface TopicCatalogItem {
  id: string;
  code: string;
  nameVi: string;
  displayOrder: number;
  isActive: boolean;
}

/**
 * BA Mục 5.2 & Phụ lục 4.3 — Lớp 1: Payload JSON nguyên bản từ Google Business Profile API
 * Chỉ ghi/lưu khi Google Policy Gate allowRawPayloadStorage = true
 */
export interface RawReviewPayload {
  id: string;
  syncJobId: string | null;
  googleLocationId: string;
  locationResourceName: string;
  apiMethod: 'LIST_REVIEWS' | 'BATCH_GET_REVIEWS';
  pageNumber: number;
  pageToken: string | null;
  nextPageToken: string | null;
  httpStatus: number;
  reviewCount: number;
  rawPayload: Record<string, unknown>;
  fetchedAt: string;
  expiresAt: string | null;
}

/**
 * BA Mục 5.2 & Phụ lục 4.3 — Lớp 2: Dữ liệu Review chuẩn hóa (chống trùng theo Location ID + Review ID)
 */
export interface Review {
  id: string;
  googleLocationId: string;
  hotelId: string | null;
  googleReviewId: string;
  googleReviewName: string;
  reviewerDisplayName: string;
  reviewerProfilePhotoUrl: string | null;
  reviewerIsAnonymous: boolean;
  starRating: number | null;
  rawComment: string | null;
  normalizedComment: string | null;
  detectedLanguage: string | null;
  isRatingOnly: boolean;
  googleCreateTime: string;
  googleUpdateTime: string;
  contentHash: string;
  googleReplyComment: string | null;
  googleReplyUpdateTime: string | null;
  googleReviewState: GoogleReviewState;
  googleReplyState: GoogleReplyState;
  lastSyncedAt: string;
  googleCacheExpiresAt: string | null; // NULL only when allowLongTermStorage = true
  createdAt: string;
  updatedAt: string;
}

export interface ReviewRevisionHistory {
  id: string;
  reviewId: string;
  revisionNumber: number;
  previousStarRating: number | null;
  previousComment: string | null;
  previousGoogleUpdateTime: string;
  detectedAt: string;
}

export interface ReviewAnalysis {
  id: string;
  reviewId: string;
  analysisVersion: number;
  isLatest: boolean;
  analysisStatus: 'PENDING' | 'COMPLETED' | 'FAILED' | 'SKIPPED_RATING_ONLY';
  aiProvider: string;
  aiModel: string;
  promptVersion: string;
  aiSentiment: Sentiment | null;
  aiSeverity: Severity | null;
  aiPriority: Priority | null;
  aiSummaryVi: string | null;
  aiExtractedIssues: string[];
  aiSuggestedAction: string | null;
  aiSuggestedReply: string | null;
  aiConfidenceScore: number | null;
  createdAt: string;
}

export interface ReviewTopic {
  id: string;
  reviewId: string;
  reviewAnalysisId: string | null;
  topicId: string;
  topicSentiment: Sentiment;
  source: 'AI';
  isActive: boolean;
  evidenceSnippet: string | null;
  createdAt: string;
}

/**
 * BA Nguyên tắc quyết định, Mục 6.3, Phụ lục 3 & 4.4:
 * Cổng Chính sách Google (Policy Feature Flags) & Retention TTL.
 * MẶC ĐỊNH TẮT lưu dài hạn, TẮT Raw JSON lâu dài, TẮT AI, TẮT lịch sử cho tới khi có văn bản xác nhận của Google.
 */
export interface GooglePolicyConfig {
  googleWrittenApprovalRef: string; // Mã phản hồi / công văn xác nhận bằng văn bản từ Google
  allowRawPayloadStorage: boolean; // Lưu nguyên payload JSON trong raw_review_payloads
  allowLongTermStorage: boolean; // Lưu lâu dài (>30 ngày); nếu false áp dụng TTL retentionDays <= 30
  retentionDays: number; // 1..30 khi lưu tạm
  allowRevisionHistory: boolean; // Lưu lịch sử sửa đổi review_revision_history
  allowAiProcessing: boolean; // Chạy AI phân loại/tóm tắt & gửi aiMetadata sang Hub
  allowHistoricalMetrics: boolean; // Lưu chỉ số averageRating / totalReviewCount theo kỳ
  updatedAt: string;
  updatedBy: string;
}

/**
 * BA Mục 3.2, F03, F09 — Cấu hình lịch chạy tự động (Cron Scheduler)
 */
export interface SchedulerConfig {
  enabled: boolean;
  intervalMinutes: number; // 15..1440
  useBatchGetReviews: boolean; // Gom lô tối đa 50 địa điểm / request batchGetReviews
  syncBranchesBeforePull: boolean; // Tự gọi GET /api/branches trước khi kéo review
  autoPushHubAfterPull: boolean; // Tự đẩy bản ghi mới sang Hub sau khi kéo
  autoPurgeExpired: boolean; // Tự chạy TTL purge dọn dữ liệu hết hạn
  lastRunAt: string | null;
  lastRunStatus: 'IDLE' | 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED';
  lastRunSummary: string | null;
}

export interface SyncJob {
  id: string;
  googleLocationId: string;
  apiMethod: 'LIST_REVIEWS' | 'BATCH_GET_REVIEWS';
  triggerType: 'SCHEDULED' | 'MANUAL' | 'PUBSUB';
  status: 'RUNNING' | 'SUCCESS' | 'PARTIAL_ERROR' | 'FAILED';
  pagesFetched: number;
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  errorLog: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/**
 * BA Mục 4 Bước 6, Mục 7.1, F07 — Nhật ký đối chiếu Gửi/Nhận & Hàng đợi Retry sang A25 Hub (lưu PostgreSQL)
 */
export interface HubDeliveryLog {
  id: string;
  eventType: 'HUB_CONNECTION_TEST' | 'REVIEWS_BATCH_SYNC';
  targetUrl: string;
  hotelCount: number;
  sentCount: number;
  acceptedCount: number | null;
  failedCount: number;
  failedReviewIds: string[];
  httpStatus: number | null;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  retryCount: number;
  durationMs: number;
  responsePreview: string | null;
  errorMessage: string | null;
  sentAt: string;
  triggeredBy: string;
}

/**
 * BA Mục 5.2, 6.4, Phụ lục 4.3 — Snapshot chỉ số địa điểm theo kỳ (CHỈ lưu khi allowHistoricalMetrics = true)
 */
export interface LocationMetricSnapshot {
  id: string;
  googleLocationId: string;
  hotelId: string | null;
  snapshotDate: string; // YYYY-MM-DD (Asia/Ho_Chi_Minh)
  averageRating: number | null;
  totalReviewCount: number;
  star1Count: number;
  star2Count: number;
  star3Count: number;
  star4Count: number;
  star5Count: number;
  ratingOnlyCount: number;
  capturedAt: string;
}

/**
 * BA Mục 2.1 #7 & Mục 4 Bước 7 — Cảnh báo vận hành chủ động khi đồng bộ/OAuth/Quota/Hub gặp sự cố
 */
export type AlertCategory =
  | 'OAUTH_ERROR'
  | 'QUOTA_ZERO_OR_429'
  | 'SYNC_FAILED'
  | 'HUB_DELIVERY_FAILED'
  | 'SCHEDULER_ERROR'
  | 'TEST_ALERT';

export interface OperationalAlert {
  id: string;
  category: AlertCategory;
  severity: 'WARNING' | 'CRITICAL';
  title: string;
  message: string;
  entityRef: string | null;
  status: 'OPEN' | 'ACKNOWLEDGED';
  webhookDispatched: boolean;
  createdAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
}

export interface AlertConfig {
  enabled: boolean;
  webhookUrl: string;
  hasWebhookSecret: boolean;
  notifyOnSyncFailure: boolean;
  notifyOnAuthOrQuota: boolean;
  notifyOnHubFailure: boolean;
}

/**
 * BA Mục 6.1 [4] — Cấu hình nhận thông báo real-time từ Google Cloud Pub/Sub Notifications API
 */
export interface PubSubConfig {
  enabled: boolean;
  topicName: string;
  hasVerificationToken: boolean;
  autoPushHubOnEvent: boolean;
  lastEventAt: string | null;
  totalEventsReceived: number;
}

/**
 * BA Phụ lục 4.3 — Nhật ký kỹ thuật bất biến (KHÔNG lưu nội dung review hay token bí mật)
 */
export interface AuditLog {
  id: number;
  actorUserId: string | null;
  actorRoleSnapshot: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  status: 'SUCCESS' | 'FAILURE';
  errorDetail: string | null;
  ipAddress: string;
  createdAt: string;
}

export interface GbpAccount {
  name: string;
  accountId: string;
  accountName: string;
  type: 'PERSONAL' | 'LOCATION_GROUP' | 'ORGANIZATION';
}

export interface GbpLocation {
  name: string; // accounts/{accountId}/locations/{locationId}
  accountId: string;
  locationId: string;
  title: string;
  storeCode?: string;
  placeId?: string;
  mapsUri?: string;
  address: string;
  latitude?: number | null;
  longitude?: number | null;
  openStatus?: 'OPEN' | 'CLOSED_PERMANENTLY' | 'CLOSED_TEMPORARILY' | string;
  isVerified: boolean;
}

export interface GbpReview {
  name: string;
  reviewId: string;
  reviewer?: {
    profilePhotoUrl?: string;
    displayName?: string;
    isAnonymous?: boolean;
  };
  starRating: GbpStarRating;
  comment?: string;
  createTime: string;
  updateTime: string;
  reviewReply?: {
    comment: string;
    updateTime: string;
  };
}

export interface GbpListReviewsResponse {
  reviews: GbpReview[];
  averageRating: number;
  totalReviewCount: number;
  nextPageToken?: string;
  rawPayload: Record<string, unknown>;
  httpStatus: number;
}

export interface GbpBatchGetReviewsResponse {
  locationReviews: Array<{
    locationName: string;
    review: GbpReview;
  }>;
  nextPageToken?: string;
  rawPayload: Record<string, unknown>;
  httpStatus: number;
}

export const TOPIC_CATALOG_SEED: TopicCatalogItem[] = [
  { id: 'topic-cleanliness', code: 'CLEANLINESS', nameVi: 'Vệ sinh / Mùi', displayOrder: 1, isActive: true },
  { id: 'topic-room', code: 'ROOM_QUALITY', nameVi: 'Phòng ốc & Cơ sở vật chất', displayOrder: 2, isActive: true },
  { id: 'topic-equipment', code: 'EQUIPMENT', nameVi: 'Trang thiết bị & Kỹ thuật', displayOrder: 3, isActive: true },
  { id: 'topic-staff', code: 'STAFF_ATTITUDE', nameVi: 'Thái độ nhân viên', displayOrder: 4, isActive: true },
  { id: 'topic-checkin', code: 'CHECKIN_CHECKOUT', nameVi: 'Check-in / Check-out', displayOrder: 5, isActive: true },
  { id: 'topic-booking', code: 'BOOKING', nameVi: 'Đặt phòng & OTA', displayOrder: 6, isActive: true },
  { id: 'topic-pricing', code: 'PRICING', nameVi: 'Giá cả & Giá trị', displayOrder: 7, isActive: true },
  { id: 'topic-location', code: 'LOCATION', nameVi: 'Vị trí & Di chuyển', displayOrder: 8, isActive: true },
  { id: 'topic-noise', code: 'NOISE', nameVi: 'Tiếng ồn & Cách âm', displayOrder: 9, isActive: true },
  { id: 'topic-services', code: 'SERVICES_AMENITIES', nameVi: 'Ăn sáng & Tiện ích', displayOrder: 10, isActive: true },
  { id: 'topic-payment', code: 'PAYMENT', nameVi: 'Thanh toán & Hóa đơn', displayOrder: 11, isActive: true },
  { id: 'topic-other', code: 'OTHER', nameVi: 'Khác / An ninh', displayOrder: 12, isActive: true },
];
