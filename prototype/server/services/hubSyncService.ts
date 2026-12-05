import crypto from 'node:crypto';
import type { HubDeliveryLog, Review, User } from '../types.js';
import type { IncomingHubBranch, PrototypeStore } from './store.js';
import { AI_GUARDRAIL_DISCLAIMER } from './aiService.js';

export type HubAuthType = 'BEARER' | 'API_KEY_HEADER' | 'HMAC_ONLY' | 'NONE';

export interface HubPublicConfig {
  enabled: boolean;
  hubBaseUrl: string;
  hubBranchesUrl: string;
  webhookUrl: string;
  authType: HubAuthType;
  apiKeyHeaderName: string;
  hasSecret: boolean;
  autoPushOnSync: boolean;
}

export interface A25HubReviewRecord {
  externalReviewId: string; // Location ID + Review ID unique deduplication key
  googleLocationId: string;
  googleReviewId: string;
  businessDate: string; // YYYY-MM-DD (UTC+7)
  branchId: string | null; // Hub Branch ID
  branchName: string;
  hotelCode: string;
  region: string;
  customerName: string;
  roomNumber: string | null;
  channel: 'Google Maps';
  categories: string[];
  reviewType: 'Phản ánh' | 'Hài lòng' | 'Trung lập' | 'Góp ý';
  processingStatus: 'Chờ xử lý' | 'Đang xử lý' | 'Xử lý lại' | 'Đã xử lý' | 'Lưu trữ';
  responderName: string | null;
  shortSummary: string | null;
  fullContent: string | null;
  starRating: number | null;
  googleCreateTime: string;
  googleUpdateTime: string;
  googleReplyComment: string | null;
  googleReplyUpdateTime: string | null;
  googleMapsUrl: string | null;
  /** Included ONLY when Google Policy allowAiProcessing = true */
  aiMetadata?: {
    sentiment: string | null;
    severity: string | null;
    priority: string | null;
    extractedIssues: string[];
    suggestedAction: string | null;
    disclaimer: string;
  };
}

export interface HubPushPayload {
  schemaVersion: '1.2-a25hub-connector';
  deliveryId: string;
  eventType: HubDeliveryLog['eventType'];
  sourceSystem: 'A25_GBP_CONNECTOR';
  policySnapshot: {
    allowRawPayloadStorage: boolean;
    allowLongTermStorage: boolean;
    retentionDays: number;
    allowAiProcessing: boolean;
    googleWrittenApprovalRef: string;
  };
  sentAt: string;
  summary: {
    hotelCount: number;
    reviewCount: number;
    rawPayloadCount: number;
  };
  items: A25HubReviewRecord[];
  /** Attached ONLY when Google Policy allowRawPayloadStorage = true */
  rawPayloads?: Array<{
    payloadId: string;
    googleLocationId: string;
    locationResourceName: string;
    apiMethod: string;
    pageNumber: number;
    fetchedAt: string;
    expiresAt: string | null;
    rawPayload: Record<string, unknown>;
  }>;
  hotels: Array<{
    hotelCode: string;
    hubHotelId: string | null;
    googleLocationId: string | null;
    branchName: string;
    hotelName: string;
    region: string;
    address: string;
    googleAverageRating: number | null;
    googleTotalReviews: number;
    reviewCountInBatch: number;
  }>;
}

export function extractRoomNumber(comment: string | null): string | null {
  if (!comment) return null;
  const match = comment.match(/(?:phòng|phong|p\.|room\s*#?)\s*(\d{2,4}[A-Za-z]?)\b/i);
  return match ? match[1].toUpperCase() : null;
}

export function toVnBusinessDate(iso: string): string {
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  return new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export function mapTopicsToHubCategories(topicCodes: string[], rawComment: string | null): string[] {
  const lower = (rawComment ?? '').toLowerCase();
  const hasBreakfast = /ăn sáng|bữa sáng|buffet|breakfast|조식/.test(lower);
  const hasInsects = /côn trùng|gián|muỗi|kiến|rệp|ruồi|cockroach|mosquito|bug|insect|ant/.test(lower);
  const categories = new Set<string>();

  if (hasInsects) categories.add('Côn trùng');
  if (hasBreakfast) categories.add('Ăn sáng');

  for (const code of topicCodes) {
    switch (code) {
      case 'CLEANLINESS':
        categories.add('Vệ sinh / Mùi');
        break;
      case 'EQUIPMENT':
        categories.add('Kỹ thuật');
        break;
      case 'ROOM_QUALITY':
      case 'NOISE':
        categories.add('Cơ sở vật chất');
        break;
      case 'STAFF_ATTITUDE':
        categories.add('Thái độ');
        break;
      case 'CHECKIN_CHECKOUT':
      case 'BOOKING':
      case 'PAYMENT':
        categories.add('Nghiệp vụ');
        break;
      case 'PRICING':
        categories.add('Giá');
        break;
      case 'SERVICES_AMENITIES':
        categories.add(hasBreakfast ? 'Ăn sáng' : 'Cơ sở vật chất');
        break;
      default:
        categories.add('Khác');
        break;
    }
  }
  return Array.from(categories);
}

function toHubBranchName(hotelName: string, address: string): string {
  const parts = hotelName.split(' - ');
  if (parts.length >= 2) return parts.slice(1).join(' - ').trim();
  return address.split(',')[0].trim();
}

const MAX_HUB_RETRIES = 5;

export class HubSyncService {
  private enabled: boolean;
  private hubBaseUrl: string;
  private hubBranchesUrl: string;
  private webhookUrl: string;
  private authType: HubAuthType;
  private apiKeyHeaderName: string;
  private secretToken: string;
  private autoPushOnSync: boolean;
  private pendingRetryPayloads = new Map<string, HubPushPayload>();

  constructor() {
    this.hubBaseUrl = (process.env.A25_HUB_BASE_URL || 'https://api-hub.a25hotels.vn/api').replace(/\/+$/, '');
    this.hubBranchesUrl = process.env.A25_HUB_BRANCHES_URL || `${this.hubBaseUrl}/branches`;
    this.webhookUrl = process.env.A25_HUB_WEBHOOK_URL || '';
    this.authType = (process.env.A25_HUB_AUTH_TYPE as HubAuthType) || 'BEARER';
    this.apiKeyHeaderName = process.env.A25_HUB_API_KEY_HEADER || 'X-A25-API-Key';
    this.secretToken = process.env.A25_HUB_API_TOKEN || '';
    this.enabled = Boolean(this.webhookUrl);
    this.autoPushOnSync = process.env.A25_HUB_AUTO_PUSH === 'true';
  }

  public getPublicConfig(): HubPublicConfig {
    return {
      enabled: this.enabled,
      hubBaseUrl: this.hubBaseUrl,
      hubBranchesUrl: this.hubBranchesUrl,
      webhookUrl: this.webhookUrl,
      authType: this.authType,
      apiKeyHeaderName: this.apiKeyHeaderName,
      hasSecret: this.secretToken.length > 0,
      autoPushOnSync: this.autoPushOnSync,
    };
  }

  public updateConfig(params: {
    enabled?: boolean;
    hubBaseUrl?: string;
    hubBranchesUrl?: string;
    webhookUrl?: string;
    authType?: HubAuthType;
    apiKeyHeaderName?: string;
    secretToken?: string;
    autoPushOnSync?: boolean;
  }): HubPublicConfig {
    if (typeof params.enabled === 'boolean') this.enabled = params.enabled;
    if (params.hubBaseUrl !== undefined && params.hubBaseUrl.trim()) {
      this.hubBaseUrl = params.hubBaseUrl.trim().replace(/\/+$/, '');
      if (params.hubBranchesUrl === undefined) {
        this.hubBranchesUrl = `${this.hubBaseUrl}/branches`;
      }
    }
    if (params.hubBranchesUrl !== undefined && params.hubBranchesUrl.trim()) {
      this.hubBranchesUrl = params.hubBranchesUrl.trim();
    }
    if (params.webhookUrl !== undefined) {
      this.webhookUrl = params.webhookUrl.trim();
    }
    if (params.authType && ['BEARER', 'API_KEY_HEADER', 'HMAC_ONLY', 'NONE'].includes(params.authType)) {
      this.authType = params.authType;
    }
    if (params.apiKeyHeaderName !== undefined && params.apiKeyHeaderName.trim()) {
      this.apiKeyHeaderName = params.apiKeyHeaderName.trim();
    }
    if (params.secretToken !== undefined && params.secretToken.trim() !== '') {
      this.secretToken = params.secretToken.trim().replace(/^Bearer\s+/i, '').trim();
    }
    if (typeof params.autoPushOnSync === 'boolean') {
      this.autoPushOnSync = params.autoPushOnSync;
    }
    return this.getPublicConfig();
  }

  public isAutoPushReady(): boolean {
    return this.enabled && this.autoPushOnSync && this.webhookUrl.length > 0;
  }

  public exportPersistedState() {
    return {
      enabled: this.enabled,
      hubBaseUrl: this.hubBaseUrl,
      hubBranchesUrl: this.hubBranchesUrl,
      webhookUrl: this.webhookUrl,
      authType: this.authType,
      apiKeyHeaderName: this.apiKeyHeaderName,
      secretToken: this.secretToken,
      autoPushOnSync: this.autoPushOnSync,
    };
  }

  public importPersistedState(state: {
    enabled?: boolean;
    hubBaseUrl?: string;
    hubBranchesUrl?: string;
    webhookUrl?: string;
    authType?: HubAuthType;
    apiKeyHeaderName?: string;
    secretToken?: string;
    autoPushOnSync?: boolean;
    autoPushOnCollect?: boolean;
  }) {
    if (typeof state.enabled === 'boolean') this.enabled = state.enabled;
    if (state.hubBaseUrl) this.hubBaseUrl = state.hubBaseUrl;
    if (state.hubBranchesUrl) this.hubBranchesUrl = state.hubBranchesUrl;
    if (state.webhookUrl !== undefined) this.webhookUrl = state.webhookUrl;
    if (state.authType) this.authType = state.authType;
    if (state.apiKeyHeaderName) this.apiKeyHeaderName = state.apiKeyHeaderName;
    if (state.secretToken) this.secretToken = state.secretToken;
    if (typeof state.autoPushOnSync === 'boolean') this.autoPushOnSync = state.autoPushOnSync;
    else if (typeof state.autoPushOnCollect === 'boolean') this.autoPushOnSync = state.autoPushOnCollect;
  }

  public async fetchBranchesFromHub(customUrl?: string, customToken?: string): Promise<{
    sourceUrl: string;
    branches: IncomingHubBranch[];
  }> {
    const targetUrl = (
      customUrl?.trim() ||
      this.hubBranchesUrl ||
      'https://api-hub.a25hotels.vn/api/branches'
    ).trim();
    if (!targetUrl) {
      throw new Error('Chưa cấu hình URL API danh mục chi nhánh A25 Hub (ví dụ: https://api-hub.a25hotels.vn/api/branches)');
    }

    const rawToken = (customToken?.trim() || this.secretToken || '').replace(/^Bearer\s+/i, '').trim();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (rawToken) {
      if (this.authType === 'API_KEY_HEADER') {
        headers[this.apiKeyHeaderName || 'X-A25-API-Key'] = rawToken;
      } else {
        headers.Authorization = `Bearer ${rawToken}`;
      }
    }

    let res: globalThis.Response;
    try {
      res = await fetch(targetUrl, { method: 'GET', headers });
    } catch (netErr) {
      const msg = netErr instanceof Error ? netErr.message : String(netErr);
      throw new Error(`Không kết nối được tới máy chủ A25 Hub (${targetUrl}): ${msg}`);
    }
    const rawText = await res.text();
    if (!res.ok) {
      throw new Error(
        `A25 Hub từ chối yêu cầu (${targetUrl}) — HTTP ${res.status}${!rawToken ? ' (chưa có Bearer Token)' : ''}: ${rawText.slice(0, 220)}`
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error(`Phản hồi từ ${targetUrl} không phải JSON hợp lệ (đầu phản hồi: ${rawText.slice(0, 120)}).`);
    }

    const extractArray = (node: unknown, depth = 0): unknown[] | null => {
      if (Array.isArray(node)) return node;
      if (!node || typeof node !== 'object' || depth > 2) return null;
      const obj = node as Record<string, unknown>;
      for (const key of ['data', 'branches', 'items', 'results', 'result', 'content', 'rows', 'list', 'records']) {
        if (Array.isArray(obj[key])) return obj[key] as unknown[];
      }
      for (const key of ['data', 'result', 'payload']) {
        if (obj[key] && typeof obj[key] === 'object') {
          const nested = extractArray(obj[key], depth + 1);
          if (nested) return nested;
        }
      }
      return null;
    };

    const list = extractArray(parsed);
    if (!list) {
      const keys =
        parsed && typeof parsed === 'object' ? Object.keys(parsed as Record<string, unknown>).join(', ') : typeof parsed;
      throw new Error(
        `API danh mục chi nhánh A25 Hub không trả về mảng chi nhánh hợp lệ (các khóa nhận được: ${keys || 'rỗng'}).`
      );
    }

    return { sourceUrl: targetUrl, branches: list as IncomingHubBranch[] };
  }

  public buildSampleContract(store: PrototypeStore): HubPushPayload {
    const pol = store.policy;
    return {
      schemaVersion: '1.2-a25hub-connector',
      deliveryId: 'dlv-sample-001',
      eventType: 'REVIEWS_BATCH_SYNC',
      sourceSystem: 'A25_GBP_CONNECTOR',
      policySnapshot: {
        allowRawPayloadStorage: pol.allowRawPayloadStorage,
        allowLongTermStorage: pol.allowLongTermStorage,
        retentionDays: pol.retentionDays,
        allowAiProcessing: pol.allowAiProcessing,
        googleWrittenApprovalRef: pol.googleWrittenApprovalRef,
      },
      sentAt: new Date().toISOString(),
      summary: { hotelCount: 1, reviewCount: 1, rawPayloadCount: pol.allowRawPayloadStorage ? 1 : 0 },
      items: [
        {
          externalReviewId: 'loc-hn-01::google-review-unique-id-001',
          googleLocationId: 'loc-hn-01',
          googleReviewId: 'google-review-unique-id-001',
          businessDate: toVnBusinessDate(new Date().toISOString()),
          branchId: '385-HOANG-QUOC-VIET',
          branchName: '385 Hoàng Quốc Việt',
          hotelCode: '385-HOANG-QUOC-VIET',
          region: 'Hà Nội',
          customerName: 'Nguyễn Hoàng Nam',
          roomNumber: '502',
          channel: 'Google Maps',
          categories: pol.allowAiProcessing ? ['Vệ sinh / Mùi', 'Kỹ thuật', 'Thái độ'] : [],
          reviewType: 'Phản ánh',
          processingStatus: 'Chờ xử lý',
          responderName: null,
          shortSummary: pol.allowAiProcessing
            ? 'Khách phản ánh chưa hài lòng (1★) liên quan đến: Vệ sinh / Mùi, Kỹ thuật, Thái độ.'
            : null,
          fullContent: 'Phòng 502 bẩn có mùi ẩm mốc, điều hòa kêu to không mát.',
          starRating: 1,
          googleCreateTime: new Date().toISOString(),
          googleUpdateTime: new Date().toISOString(),
          googleReplyComment: null,
          googleReplyUpdateTime: null,
          googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=A25+Hotel+385+Hoang+Quoc+Viet',
          ...(pol.allowAiProcessing
            ? {
                aiMetadata: {
                  sentiment: 'NEGATIVE',
                  severity: 'HIGH',
                  priority: 'P2',
                  extractedIssues: ['Vệ sinh phòng / mùi không khí', 'Trang thiết bị trục trặc'],
                  suggestedAction: 'Nhận định sơ bộ cần xác minh: Buồng phòng & Kỹ thuật kiểm tra thực tế phòng 502.',
                  disclaimer: AI_GUARDRAIL_DISCLAIMER,
                },
              }
            : {}),
        },
      ],
      hotels: [
        {
          hotelCode: '385-HOANG-QUOC-VIET',
          hubHotelId: '385-HOANG-QUOC-VIET',
          googleLocationId: 'loc-hn-29',
          branchName: '385 Hoàng Quốc Việt',
          hotelName: 'A25 Hotel - 385 Hoàng Quốc Việt',
          region: 'Hà Nội',
          address: '385 Hoàng Quốc Việt, Cầu Giấy, Hà Nội',
          googleAverageRating: 4.3,
          googleTotalReviews: 428,
          reviewCountInBatch: 1,
        },
      ],
    };
  }

  public buildReviewsPayload(
    store: PrototypeStore,
    reviews: Review[],
    eventType: HubDeliveryLog['eventType'] = 'REVIEWS_BATCH_SYNC'
  ): HubPushPayload {
    const pol = store.policy;
    const items: A25HubReviewRecord[] = [];
    const hotelCounts = new Map<string, number>();
    const locationIdsInBatch = new Set<string>();

    for (const r of reviews) {
      if (!r.hotelId) continue;
      const hotel = store.hotels.find((h) => h.id === r.hotelId);
      if (!hotel) continue;
      const gloc = store.googleLocations.find((l) => l.id === r.googleLocationId);
      locationIdsInBatch.add(r.googleLocationId);

      const analysis = pol.allowAiProcessing ? store.getLatestAnalysis(r.id) : undefined;
      const topicCodes = pol.allowAiProcessing
        ? store
            .getActiveTopics(r.id)
            .map((rt) => store.topicCatalog.find((c) => c.id === rt.topicId)?.code)
            .filter((x): x is string => Boolean(x))
        : [];
      const categories = pol.allowAiProcessing ? mapTopicsToHubCategories(topicCodes, r.rawComment) : [];

      const reviewType: A25HubReviewRecord['reviewType'] =
        analysis?.aiSentiment === 'NEGATIVE' || (r.starRating !== null && r.starRating <= 2)
          ? 'Phản ánh'
          : analysis?.aiSentiment === 'POSITIVE' || (r.starRating !== null && r.starRating >= 4)
            ? 'Hài lòng'
            : 'Trung lập';

      const branchName = toHubBranchName(hotel.name, hotel.address);
      hotelCounts.set(hotel.id, (hotelCounts.get(hotel.id) ?? 0) + 1);

      items.push({
        externalReviewId: `${gloc?.googleLocationId ?? r.googleLocationId}::${r.googleReviewId}`,
        googleLocationId: gloc?.googleLocationId ?? r.googleLocationId,
        googleReviewId: r.googleReviewId,
        businessDate: toVnBusinessDate(r.googleCreateTime),
        branchId: hotel.hubHotelId,
        branchName,
        hotelCode: hotel.hotelCode,
        region: hotel.region,
        customerName: r.reviewerDisplayName,
        roomNumber: extractRoomNumber(r.rawComment),
        channel: 'Google Maps',
        categories,
        reviewType,
        processingStatus: r.googleReviewState === 'EDITED_BY_CUSTOMER' ? 'Xử lý lại' : 'Chờ xử lý',
        responderName: r.googleReplyComment ? 'Phản hồi Google Maps' : null,
        shortSummary: pol.allowAiProcessing
          ? (analysis?.aiSummaryVi ?? r.rawComment?.slice(0, 140) ?? null)
          : (r.rawComment?.slice(0, 140) ?? null),
        fullContent: r.rawComment,
        starRating: r.starRating,
        googleCreateTime: r.googleCreateTime,
        googleUpdateTime: r.googleUpdateTime,
        googleReplyComment: r.googleReplyComment,
        googleReplyUpdateTime: r.googleReplyUpdateTime,
        googleMapsUrl: gloc?.mapsUri ?? null,
        ...(pol.allowAiProcessing && analysis
          ? {
              aiMetadata: {
                sentiment: analysis.aiSentiment,
                severity: analysis.aiSeverity,
                priority: analysis.aiPriority,
                extractedIssues: analysis.aiExtractedIssues,
                suggestedAction: analysis.aiSuggestedAction,
                disclaimer: AI_GUARDRAIL_DISCLAIMER,
              },
            }
          : {}),
      });
    }

    const hotels: HubPushPayload['hotels'] = [];
    for (const [hotelId, count] of hotelCounts.entries()) {
      const hotel = store.hotels.find((h) => h.id === hotelId);
      if (!hotel) continue;
      const gloc = store.googleLocations.find((l) => l.hotelId === hotelId);
      hotels.push({
        hotelCode: hotel.hotelCode,
        hubHotelId: hotel.hubHotelId,
        googleLocationId: gloc?.googleLocationId ?? null,
        branchName: toHubBranchName(hotel.name, hotel.address),
        hotelName: hotel.name,
        region: hotel.region,
        address: hotel.address,
        googleAverageRating: gloc?.averageRating ?? null,
        googleTotalReviews: gloc?.totalReviewCount ?? count,
        reviewCountInBatch: count,
      });
    }

    // Attach raw JSON payloads ONLY when Google Policy allowRawPayloadStorage = true
    const rawPayloads = pol.allowRawPayloadStorage
      ? store.rawPayloads
          .filter((rp) => locationIdsInBatch.has(rp.googleLocationId))
          .slice(0, 50)
          .map((rp) => ({
            payloadId: rp.id,
            googleLocationId: rp.googleLocationId,
            locationResourceName: rp.locationResourceName,
            apiMethod: rp.apiMethod,
            pageNumber: rp.pageNumber,
            fetchedAt: rp.fetchedAt,
            expiresAt: rp.expiresAt,
            rawPayload: rp.rawPayload,
          }))
      : undefined;

    return {
      schemaVersion: '1.2-a25hub-connector',
      deliveryId: `dlv-${crypto.randomUUID().slice(0, 12)}`,
      eventType,
      sourceSystem: 'A25_GBP_CONNECTOR',
      policySnapshot: {
        allowRawPayloadStorage: pol.allowRawPayloadStorage,
        allowLongTermStorage: pol.allowLongTermStorage,
        retentionDays: pol.retentionDays,
        allowAiProcessing: pol.allowAiProcessing,
        googleWrittenApprovalRef: pol.googleWrittenApprovalRef,
      },
      sentAt: new Date().toISOString(),
      summary: {
        hotelCount: hotels.length,
        reviewCount: items.length,
        rawPayloadCount: rawPayloads?.length ?? 0,
      },
      items,
      ...(rawPayloads ? { rawPayloads } : {}),
      hotels,
    };
  }

  public async sendTestPing(store: PrototypeStore, actor: User): Promise<HubDeliveryLog> {
    const pol = store.policy;
    const payload: HubPushPayload = {
      schemaVersion: '1.2-a25hub-connector',
      deliveryId: `dlv-ping-${crypto.randomUUID().slice(0, 8)}`,
      eventType: 'HUB_CONNECTION_TEST',
      sourceSystem: 'A25_GBP_CONNECTOR',
      policySnapshot: {
        allowRawPayloadStorage: pol.allowRawPayloadStorage,
        allowLongTermStorage: pol.allowLongTermStorage,
        retentionDays: pol.retentionDays,
        allowAiProcessing: pol.allowAiProcessing,
        googleWrittenApprovalRef: pol.googleWrittenApprovalRef,
      },
      sentAt: new Date().toISOString(),
      summary: { hotelCount: 0, reviewCount: 0, rawPayloadCount: 0 },
      items: [],
      hotels: [],
    };
    return this.deliverPayload(store, payload, actor, 0);
  }

  public async pushReviews(
    store: PrototypeStore,
    reviews: Review[],
    actor: User | null,
    eventType: HubDeliveryLog['eventType'] = 'REVIEWS_BATCH_SYNC'
  ): Promise<HubDeliveryLog> {
    const payload = this.buildReviewsPayload(store, reviews, eventType);
    return this.deliverPayload(store, payload, actor, 0);
  }

  /**
   * BA Mục 7.1 & F07 — Controlled Retry for FAILED / PARTIAL deliveries without creating duplicates
   */
  public async retryDelivery(
    store: PrototypeStore,
    deliveryId: string,
    actor: User
  ): Promise<HubDeliveryLog> {
    const prev = store.hubDeliveryLogs.find((d) => d.id === deliveryId);
    if (!prev) {
      throw new Error(`Không tìm thấy lượt gửi Hub "${deliveryId}"`);
    }
    if (prev.status === 'SUCCESS') {
      throw new Error('Lượt gửi này đã thành công, không cần thử lại.');
    }
    if (prev.retryCount >= MAX_HUB_RETRIES) {
      throw new Error(`Lượt gửi đã vượt quá giới hạn thử lại tối đa (${MAX_HUB_RETRIES} lần).`);
    }

    let payload = this.pendingRetryPayloads.get(deliveryId);
    if (!payload) {
      // Rebuild payload from failedReviewIds or current reviews in store
      const targetReviews =
        prev.failedReviewIds.length > 0
          ? store.reviews.filter(
              (r) =>
                prev.failedReviewIds.includes(r.googleReviewId) ||
                prev.failedReviewIds.some((fid) => fid.endsWith(`::${r.googleReviewId}`))
            )
          : store.reviews;
      payload = this.buildReviewsPayload(store, targetReviews, prev.eventType);
      payload.deliveryId = deliveryId;
    }

    return this.deliverPayload(store, payload, actor, prev.retryCount + 1, prev);
  }

  private async deliverPayload(
    store: PrototypeStore,
    payload: HubPushPayload,
    actor: User | null,
    retryCount: number,
    existingLog?: HubDeliveryLog
  ): Promise<HubDeliveryLog> {
    if (!this.webhookUrl) {
      throw new Error(
        'Chưa cấu hình URL API tiếp nhận của A25 Hub (Webhook URL). Vui lòng nhập endpoint do đơn vị quản trị Hub cung cấp.'
      );
    }

    const bodyStr = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-A25-Delivery-Id': payload.deliveryId,
      'X-A25-Event': payload.eventType,
      'X-A25-Timestamp': timestamp,
    };

    if (this.secretToken) {
      const signature = crypto
        .createHmac('sha256', this.secretToken)
        .update(`${timestamp}.${bodyStr}`)
        .digest('hex');
      headers['X-A25-Signature'] = `sha256=${signature}`;

      if (this.authType === 'BEARER') {
        headers.Authorization = `Bearer ${this.secretToken}`;
      } else if (this.authType === 'API_KEY_HEADER') {
        headers[this.apiKeyHeaderName || 'X-A25-API-Key'] = this.secretToken;
      }
    }

    const startedMs = Date.now();
    let httpStatus: number | null = null;
    let responsePreview: string | null = null;
    let errorMessage: string | null = null;
    let acceptedCount: number | null = null;
    let failedReviewIds: string[] = [];
    let status: HubDeliveryLog['status'] = 'FAILED';

    try {
      const res = await fetch(this.webhookUrl, {
        method: 'POST',
        headers,
        body: bodyStr,
      });
      httpStatus = res.status;
      const text = await res.text();
      responsePreview = text.slice(0, 300) || null;

      if (res.ok) {
        // Parse Hub reconciliation response (acceptedCount / failedIds)
        try {
          const parsed = JSON.parse(text) as {
            acceptedCount?: number;
            accepted?: number;
            inserted?: number;
            updated?: number;
            failedIds?: string[];
            failedReviewIds?: string[];
            rejectedIds?: string[];
          };
          if (typeof parsed.acceptedCount === 'number') acceptedCount = parsed.acceptedCount;
          else if (typeof parsed.accepted === 'number') acceptedCount = parsed.accepted;
          else if (typeof parsed.inserted === 'number' || typeof parsed.updated === 'number') {
            acceptedCount = (parsed.inserted ?? 0) + (parsed.updated ?? 0);
          } else {
            acceptedCount = payload.summary.reviewCount;
          }

          if (Array.isArray(parsed.failedReviewIds)) failedReviewIds = parsed.failedReviewIds.map(String);
          else if (Array.isArray(parsed.failedIds)) failedReviewIds = parsed.failedIds.map(String);
          else if (Array.isArray(parsed.rejectedIds)) failedReviewIds = parsed.rejectedIds.map(String);
        } catch {
          acceptedCount = payload.summary.reviewCount;
        }

        const hasPartialLoss =
          failedReviewIds.length > 0 ||
          (acceptedCount !== null && acceptedCount < payload.summary.reviewCount);
        status = hasPartialLoss ? 'PARTIAL' : 'SUCCESS';
      } else {
        errorMessage = `A25 Hub trả về HTTP ${res.status}: ${text.slice(0, 180)}`;
        failedReviewIds = payload.items.map((i) => i.externalReviewId);
        status = 'FAILED';
      }
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
      failedReviewIds = payload.items.map((i) => i.externalReviewId);
      status = 'FAILED';
    }

    const sentCount = payload.summary.reviewCount;
    const failedCount = status === 'SUCCESS' ? 0 : Math.max(failedReviewIds.length, sentCount - (acceptedCount ?? 0));

    if (status === 'SUCCESS') {
      this.pendingRetryPayloads.delete(payload.deliveryId);
    } else if (payload.items.length > 0) {
      this.pendingRetryPayloads.set(payload.deliveryId, payload);
    }

    const log: HubDeliveryLog = {
      id: payload.deliveryId,
      eventType: payload.eventType,
      targetUrl: this.webhookUrl,
      hotelCount: payload.summary.hotelCount,
      sentCount,
      acceptedCount,
      failedCount,
      failedReviewIds,
      httpStatus,
      status,
      retryCount,
      durationMs: Date.now() - startedMs,
      responsePreview,
      errorMessage,
      sentAt: new Date().toISOString(),
      triggeredBy: actor ? actor.fullName : 'Cron Scheduler',
    };

    if (existingLog) {
      Object.assign(existingLog, log);
    } else {
      store.hubDeliveryLogs.unshift(log);
      if (store.hubDeliveryLogs.length > 200) store.hubDeliveryLogs.length = 200;
    }

    // Technical audit log ONLY — zero review text / zero tokens (BA Phụ lục 4.3)
    store.appendAuditLog({
      actorUserId: actor?.id ?? null,
      actorRoleSnapshot: actor ? actor.roles.join(',') : 'SYSTEM_SCHEDULER',
      action:
        status === 'SUCCESS'
          ? 'HUB_DELIVERY_SUCCESS'
          : status === 'PARTIAL'
            ? 'HUB_DELIVERY_PARTIAL'
            : 'HUB_DELIVERY_FAILED',
      entityType: 'A25_HUB_INTEGRATION',
      entityId: log.id,
      beforeData: null,
      afterData: {
        eventType: log.eventType,
        hotelCount: log.hotelCount,
        sentCount: log.sentCount,
        acceptedCount: log.acceptedCount,
        failedCount: log.failedCount,
        retryCount: log.retryCount,
        httpStatus: log.httpStatus,
      },
      status: status === 'FAILED' ? 'FAILURE' : 'SUCCESS',
      errorDetail: errorMessage,
      ipAddress: '127.0.0.1',
    });

    if (status !== 'SUCCESS' && payload.eventType !== 'HUB_CONNECTION_TEST') {
      await store.raiseOperationalAlert({
        category: 'HUB_DELIVERY_FAILED',
        severity: status === 'FAILED' ? 'CRITICAL' : 'WARNING',
        title: `Đẩy dữ liệu sang A25 Hub ${status === 'PARTIAL' ? 'chỉ thành công một phần' : 'thất bại'}`,
        message: `Lượt ${log.id}: Gửi ${log.sentCount}, Hub nhận ${log.acceptedCount ?? 0}, Lỗi ${log.failedCount}. ${errorMessage || ''}`.trim(),
        entityRef: log.id,
      });
    }

    return log;
  }
}
