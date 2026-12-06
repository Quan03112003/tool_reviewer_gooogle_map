import crypto from 'node:crypto';
import {
  AlertCategory,
  AuditLog,
  GbpReview,
  GbpStarRating,
  GoogleAccountRole,
  GoogleConnection,
  GoogleLocation,
  GooglePolicyConfig,
  Hotel,
  HubDeliveryLog,
  LocationMetricSnapshot,
  OperationalAlert,
  PubSubConfig,
  RawReviewPayload,
  Review,
  ReviewAnalysis,
  ReviewRevisionHistory,
  ReviewTopic,
  SchedulerConfig,
  SyncJob,
  TOPIC_CATALOG_SEED,
  TopicCatalogItem,
  User,
} from '../types.js';
import { GbpAdapter, GbpApiError, RealGbpAdapter } from '../adapters/gbpAdapter.js';
import { GoogleAuthService } from './googleAuthService.js';
import { AuthService } from './authService.js';
import { HubSyncService } from './hubSyncService.js';
import { AlertService } from './alertService.js';
import { analyzeReviewWithAi, normalizeGoogleComment } from './aiService.js';
import { PostgresRepository, type DatabaseStatusInfo } from '../db/postgresRepository.js';
import { SEED_USERS } from '../data/seed.js';

export interface IncomingHubBranch {
  id?: string | number;
  code?: string;
  branchCode?: string;
  branch_code?: string;
  name?: string;
  branchName?: string;
  branch_name?: string;
  brand?: string;
  region?: string | { name?: string; title?: string };
  regionName?: string;
  region_name?: string;
  city?: string;
  area?: string;
  address?: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  status?: string;
  isActive?: boolean;
  is_active?: boolean;
  active?: boolean;
}

export interface HubBranchSyncResult {
  source: 'HUB_API' | 'JSON_PAYLOAD';
  sourceUrl: string | null;
  totalIncoming: number;
  skippedFallback: number;
  created: number;
  updated: number;
  unchanged: number;
  totalHotelsAfter: number;
  newBranches: Array<{ id: string; hotelCode: string; name: string; region: string }>;
}

function normalizeTextKey(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeHubRegion(raw?: string | null): string {
  const clean = String(raw ?? '').trim();
  if (!clean) return 'Cơ sở lẻ';
  const key = normalizeTextKey(clean);
  if (key.includes('ha noi') || key === 'hn' || key === 'hanoi') return 'Hà Nội';
  if (key.includes('ho chi minh') || key === 'hcm' || key === 'tphcm' || key.includes('sai gon')) {
    return 'Hồ Chí Minh';
  }
  if (key.includes('co so le') || key === 'tinh' || key === 'khac' || key === 'other') {
    return 'Cơ sở lẻ';
  }
  return clean;
}

function stripBrandPrefix(hotelName: string): string {
  const parts = hotelName.split(' - ');
  return parts.length >= 2 ? parts.slice(1).join(' - ').trim() : hotelName.trim();
}

/**
 * Normalize A25 branch core name for smart GBP <-> A25 Hub matching
 * e.g., "A25 Premium Hotel - 19 Chả Cá" -> "19 cha ca"
 *       "A25 Hotel - 109 Trúc Bạch"     -> "109 truc bach"
 */
function normalizeBranchCoreKey(input: string): string {
  const stripped = stripBrandPrefix(input);
  return normalizeTextKey(stripped)
    .replace(/^(khach san|hotel)?\s*a25\s*(premium|luxury|hotel|hotels|boutique)?\s*(hotel)?\s*/i, '')
    .trim();
}

function buildBranchCodeFromName(name: string): string {
  return (
    normalizeTextKey(name)
      .toUpperCase()
      .replace(/\s+/g, '-')
      .slice(0, 32) || `A25-${Date.now().toString().slice(-5)}`
  );
}

const STAR_ENUM_MAP: Record<GbpStarRating, number | null> = {
  STAR_RATING_UNSPECIFIED: null,
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
};

function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function addDays(iso: string, days: number): string {
  return new Date(new Date(iso).getTime() + days * 86400 * 1000).toISOString();
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export class PrototypeStore {
  public users: User[] = [];
  public hotels: Hotel[] = [];
  public googleConnections: GoogleConnection[] = [];
  public googleLocations: GoogleLocation[] = [];
  public topicCatalog: TopicCatalogItem[] = [...TOPIC_CATALOG_SEED];
  public rawPayloads: RawReviewPayload[] = [];
  public reviews: Review[] = [];
  public reviewRevisions: ReviewRevisionHistory[] = [];
  public reviewAnalyses: ReviewAnalysis[] = [];
  public reviewTopics: ReviewTopic[] = [];
  public syncJobs: SyncJob[] = [];
  public hubDeliveryLogs: HubDeliveryLog[] = [];
  public metricSnapshots: LocationMetricSnapshot[] = [];
  public operationalAlerts: OperationalAlert[] = [];
  public readonly alerts = new AlertService();

  private pubsubState = {
    enabled: false,
    topicName: '',
    verificationToken: '',
    autoPushHubOnEvent: false,
    lastEventAt: null as string | null,
    totalEventsReceived: 0,
  };
  private _auditLogs: AuditLog[] = [];
  private auditSeq = 1;

  /**
   * BA Nguyên tắc quyết định & Phụ lục 4.4:
   * Mặc định TẮT lưu dài hạn, TẮT lưu Raw JSON, TẮT AI, TẮT lịch sử sửa đổi cho tới khi Google xác nhận bằng văn bản.
   */
  public policy: GooglePolicyConfig = {
    googleWrittenApprovalRef: '',
    allowRawPayloadStorage: false,
    allowLongTermStorage: false,
    retentionDays: 30,
    allowRevisionHistory: false,
    allowAiProcessing: false,
    allowHistoricalMetrics: false,
    updatedAt: new Date().toISOString(),
    updatedBy: 'Hệ thống (Mặc định an toàn theo chính sách Google)',
  };

  public schedulerConfig: SchedulerConfig = {
    enabled: false,
    intervalMinutes: 60,
    useBatchGetReviews: true,
    syncBranchesBeforePull: false,
    autoPushHubAfterPull: false,
    autoPurgeExpired: true,
    lastRunAt: null,
    lastRunStatus: 'IDLE',
    lastRunSummary: null,
  };

  private pgRepo: PostgresRepository | null = null;
  private databaseUrl: string | null = null;
  private dbConnectionError: string | null = null;
  private autoPersist = false;

  public readonly googleAuth: GoogleAuthService;
  public readonly gbpAdapter: GbpAdapter;
  public readonly auth: AuthService;
  public readonly hubSync: HubSyncService;

  constructor(
    customGbpAdapter?: GbpAdapter,
    googleAuth?: GoogleAuthService,
    options?: {
      databaseUrl?: string | null;
    }
  ) {
    this.googleAuth = googleAuth ?? new GoogleAuthService();
    this.gbpAdapter =
      customGbpAdapter ??
      new RealGbpAdapter((connId) => this.googleAuth.getValidAccessToken(connId));
    this.auth = new AuthService();
    this.hubSync = new HubSyncService();
    this.databaseUrl =
      options?.databaseUrl !== undefined ? options.databaseUrl : (process.env.DATABASE_URL || null);
  }

  public get auditLogs(): readonly AuditLog[] {
    return this._auditLogs;
  }

  public hydrateAuditLogsFromDb(logs: AuditLog[]): void {
    this._auditLogs = logs;
    const maxId = logs.reduce((max, l) => (l.id > max ? l.id : max), 0);
    this.auditSeq = maxId + 1;
  }

  public enableAutoPersist(): void {
    this.autoPersist = true;
  }

  public persistChanges(): void {
    if (!this.pgRepo) return;
    this.pgRepo.scheduleSync(this);
  }

  public async flushDatabase(): Promise<void> {
    if (!this.pgRepo) return;
    await this.pgRepo.flush();
  }

  public async syncDatabaseNow(): Promise<void> {
    if (!this.pgRepo) return;
    await this.pgRepo.syncFromStore(this);
  }

  public async closeDatabase(): Promise<void> {
    if (!this.pgRepo) return;
    await this.pgRepo.close();
    this.pgRepo = null;
  }

  public async connectAndLoadDatabase(): Promise<{ loadedFromDb: boolean; status: DatabaseStatusInfo }> {
    if (!this.databaseUrl) {
      return { loadedFromDb: false, status: await this.getDatabaseStatus() };
    }
    try {
      const repo = new PostgresRepository(this.databaseUrl);
      await repo.connectAndInit();
      this.pgRepo = repo;
      this.dbConnectionError = null;
      const loaded = await repo.loadIntoStore(this);
      return { loadedFromDb: loaded, status: await repo.getHealthStatus() };
    } catch (err) {
      this.pgRepo = null;
      this.dbConnectionError = err instanceof Error ? err.message : String(err);
      console.error('[A25 PostgreSQL Warning] Không kết nối được PostgreSQL:', this.dbConnectionError);
      return { loadedFromDb: false, status: await this.getDatabaseStatus() };
    }
  }

  public async getDatabaseStatus(): Promise<DatabaseStatusInfo> {
    if (this.pgRepo) return this.pgRepo.getHealthStatus();
    return {
      engine: 'IN_MEMORY_FALLBACK',
      connected: false,
      databaseName: null,
      hostPreview: this.databaseUrl ? 'configured-but-unreachable' : null,
      lastPersistedAt: null,
      lastError:
        this.dbConnectionError ||
        'Chưa cấu hình DATABASE_URL trong prototype/.env.local — dữ liệu đang chạy tạm trên RAM.',
    };
  }

  public getActiveAdapter(): GbpAdapter {
    return this.gbpAdapter;
  }

  public appendAuditLog(entry: Omit<AuditLog, 'id' | 'createdAt'>): AuditLog {
    const log: AuditLog = {
      ...entry,
      id: this.auditSeq++,
      createdAt: new Date().toISOString(),
    };
    this._auditLogs.unshift(log);
    if (this.autoPersist) this.persistChanges();
    return log;
  }

  public async initializeWithSeedData() {
    this.users = structuredClone(SEED_USERS);
    this.auth.initializeDefaultPasswords(this.users);
    // Zero mock hotels, zero mock Google connections/locations, zero mock reviews!
  }

  /**
   * BA Nguyên tắc quyết định & Phụ lục 4.4 — Cập nhật Policy Gate & Retention TTL
   */
  public updatePolicy(
    patch: Partial<
      Pick<
        GooglePolicyConfig,
        | 'googleWrittenApprovalRef'
        | 'allowRawPayloadStorage'
        | 'allowLongTermStorage'
        | 'retentionDays'
        | 'allowRevisionHistory'
        | 'allowAiProcessing'
        | 'allowHistoricalMetrics'
      >
    >,
    actor: User
  ): GooglePolicyConfig {
    const before = { ...this.policy };
    const next: GooglePolicyConfig = { ...this.policy };

    if (patch.googleWrittenApprovalRef !== undefined) {
      next.googleWrittenApprovalRef = String(patch.googleWrittenApprovalRef).trim();
    }
    if (typeof patch.allowRawPayloadStorage === 'boolean') {
      next.allowRawPayloadStorage = patch.allowRawPayloadStorage;
    }
    if (typeof patch.allowLongTermStorage === 'boolean') {
      if (patch.allowLongTermStorage && !next.googleWrittenApprovalRef) {
        throw new Error(
          'Theo chính sách Google (BA Mục 4.4), bắt buộc nhập Mã văn bản / Phản hồi xác nhận của Google trước khi bật chế độ Lưu trữ dài hạn.'
        );
      }
      next.allowLongTermStorage = patch.allowLongTermStorage;
    }
    if (patch.retentionDays !== undefined) {
      const days = Math.round(Number(patch.retentionDays));
      if (!Number.isFinite(days) || days < 1 || days > 30) {
        throw new Error('Thời hạn lưu tạm (Retention TTL) phải nằm trong khoảng 1 đến 30 ngày theo chính sách Google.');
      }
      next.retentionDays = days;
    }
    if (typeof patch.allowRevisionHistory === 'boolean') {
      next.allowRevisionHistory = patch.allowRevisionHistory;
    }
    if (typeof patch.allowAiProcessing === 'boolean') {
      next.allowAiProcessing = patch.allowAiProcessing;
    }
    if (typeof patch.allowHistoricalMetrics === 'boolean') {
      next.allowHistoricalMetrics = patch.allowHistoricalMetrics;
    }

    next.updatedAt = new Date().toISOString();
    next.updatedBy = actor.fullName;
    this.policy = next;

    // Recalculate expiry on existing reviews/rawPayloads if switched to temporary retention
    const now = new Date().toISOString();
    const newExpiry = next.allowLongTermStorage ? null : addDays(now, next.retentionDays);
    for (const r of this.reviews) {
      if (next.allowLongTermStorage) r.googleCacheExpiresAt = null;
      else if (!r.googleCacheExpiresAt) r.googleCacheExpiresAt = newExpiry;
    }
    for (const rp of this.rawPayloads) {
      if (next.allowLongTermStorage) rp.expiresAt = null;
      else if (!rp.expiresAt) rp.expiresAt = newExpiry;
    }

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'GOOGLE_POLICY_UPDATED',
      entityType: 'GOOGLE_POLICY',
      entityId: 'policy',
      beforeData: {
        allowRawPayloadStorage: before.allowRawPayloadStorage,
        allowLongTermStorage: before.allowLongTermStorage,
        retentionDays: before.retentionDays,
        allowAiProcessing: before.allowAiProcessing,
      },
      afterData: {
        allowRawPayloadStorage: next.allowRawPayloadStorage,
        allowLongTermStorage: next.allowLongTermStorage,
        retentionDays: next.retentionDays,
        allowRevisionHistory: next.allowRevisionHistory,
        allowAiProcessing: next.allowAiProcessing,
        allowHistoricalMetrics: next.allowHistoricalMetrics,
        hasWrittenApprovalRef: Boolean(next.googleWrittenApprovalRef),
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    this.persistChanges();
    return this.policy;
  }

  /**
   * BA Phụ lục 4.4 & 4.5 — Tự động xóa dữ liệu hết hạn TTL (Retention Auto-Purge)
   */
  public async runRetentionPurge(actor: User | null): Promise<{
    executedAt: string;
    skippedLongTerm: boolean;
    purgedRawPayloads: number;
    purgedReviews: number;
  }> {
    const nowIso = new Date().toISOString();
    if (this.policy.allowLongTermStorage) {
      return {
        executedAt: nowIso,
        skippedLongTerm: true,
        purgedRawPayloads: 0,
        purgedReviews: 0,
      };
    }

    const nowMs = Date.now();
    const beforeRaw = this.rawPayloads.length;
    this.rawPayloads = this.rawPayloads.filter(
      (rp) => !rp.expiresAt || new Date(rp.expiresAt).getTime() > nowMs
    );
    const purgedRawPayloads = beforeRaw - this.rawPayloads.length;

    const expiredReviewIds = new Set(
      this.reviews
        .filter((r) => r.googleCacheExpiresAt && new Date(r.googleCacheExpiresAt).getTime() <= nowMs)
        .map((r) => r.id)
    );
    const purgedReviews = expiredReviewIds.size;

    if (purgedReviews > 0) {
      this.reviews = this.reviews.filter((r) => !expiredReviewIds.has(r.id));
      this.reviewRevisions = this.reviewRevisions.filter((rv) => !expiredReviewIds.has(rv.reviewId));
      this.reviewAnalyses = this.reviewAnalyses.filter((a) => !expiredReviewIds.has(a.reviewId));
      this.reviewTopics = this.reviewTopics.filter((t) => !expiredReviewIds.has(t.reviewId));
    }

    if (this.pgRepo) {
      await this.pgRepo.purgeExpiredData(nowIso);
    }

    this.appendAuditLog({
      actorUserId: actor?.id ?? null,
      actorRoleSnapshot: actor ? actor.roles.join(',') : 'SYSTEM_SCHEDULER',
      action: 'RETENTION_TTL_PURGE_EXECUTED',
      entityType: 'GOOGLE_POLICY',
      entityId: 'ttl_purge',
      beforeData: null,
      afterData: { purgedRawPayloads, purgedReviews, retentionDays: this.policy.retentionDays },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    return {
      executedAt: nowIso,
      skippedLongTerm: false,
      purgedRawPayloads,
      purgedReviews,
    };
  }

  public async clearAllReviewsAndPayloads(actor: User): Promise<{
    clearedReviews: number;
    clearedRawPayloads: number;
  }> {
    const clearedReviews = this.reviews.length;
    const clearedRawPayloads = this.rawPayloads.length;

    this.reviews = [];
    this.rawPayloads = [];
    this.reviewRevisions = [];
    this.reviewAnalyses = [];
    this.reviewTopics = [];
    for (const l of this.googleLocations) {
      l.totalReviewCount = 0;
      l.averageRating = null;
      l.lastSyncWatermark = null;
    }

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'REVIEWS_AND_PAYLOADS_CLEARED',
      entityType: 'SYSTEM',
      entityId: 'dataset',
      beforeData: { clearedReviews, clearedRawPayloads },
      afterData: { hotelsKept: this.hotels.length },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    if (this.pgRepo) {
      await this.pgRepo.clearAllReviewsAndPayloads(this);
    }
    return { clearedReviews, clearedRawPayloads };
  }

  public createHotel(params: {
    hotelCode: string;
    branchName?: string;
    name?: string;
    brand?: string;
    region: string;
    address: string;
    latitude?: number | null;
    longitude?: number | null;
    hubHotelId?: string | null;
    googleConnectionId?: string | null;
    googleAccountId?: string | null;
    googleAccountRole?: GoogleAccountRole;
    googleLocationId?: string | null;
    googlePlaceId?: string | null;
    actor: User;
  }): { hotel: Hotel; googleLocation: GoogleLocation | null } {
    const rawCode = String(params.hotelCode ?? '').trim().toUpperCase();
    const cleanBranch = String(params.branchName ?? '').trim();
    const cleanBrand = String(params.brand ?? 'A25 Hotel').trim() || 'A25 Hotel';
    const cleanName = String(params.name ?? '').trim() || (cleanBranch ? `${cleanBrand} - ${cleanBranch}` : '');
    const cleanAddress = String(params.address ?? '').trim();
    const cleanRegion = normalizeHubRegion(params.region);

    if (!rawCode) throw new Error('Vui lòng nhập Mã chi nhánh A25 (ví dụ: 99-TRAN-HUNG-DAO)');
    if (!cleanName) throw new Error('Vui lòng nhập Tên chi nhánh khách sạn');
    if (!cleanAddress) throw new Error('Vui lòng nhập Địa chỉ chi nhánh');

    const dup = this.hotels.find(
      (h) =>
        h.hotelCode.toLowerCase() === rawCode.toLowerCase() ||
        (params.hubHotelId && h.hubHotelId?.toLowerCase() === params.hubHotelId.trim().toLowerCase())
    );
    if (dup) throw new Error(`Mã chi nhánh "${rawCode}" đã tồn tại (${dup.name})`);

    const slug = rawCode.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || crypto.randomUUID().slice(0, 6);
    const id = this.hotels.some((h) => h.id === `hotel-${slug}`)
      ? `hotel-${slug}-${crypto.randomUUID().slice(0, 4)}`
      : `hotel-${slug}`;

    const hotel: Hotel = {
      id,
      hotelCode: rawCode,
      name: cleanName,
      region: cleanRegion,
      address: cleanAddress,
      latitude: toNullableNumber(params.latitude),
      longitude: toNullableNumber(params.longitude),
      hubHotelId: params.hubHotelId !== undefined ? (params.hubHotelId?.trim() || null) : rawCode,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    this.hotels.push(hotel);

    let gloc: GoogleLocation | null = null;
    const conn = params.googleConnectionId
      ? this.googleConnections.find((c) => c.id === params.googleConnectionId)
      : undefined;
    const locId = params.googleLocationId?.trim();
    const accId = params.googleAccountId?.trim() || conn?.googleAccountId || '';
    if (conn && accId && locId) {
      const query = encodeURIComponent(`${cleanBrand} ${cleanAddress}`);
      gloc = {
        id: `gloc-${locId}`,
        hotelId: hotel.id,
        googleConnectionId: conn.id,
        googleAccountId: accId,
        googleAccountRole: params.googleAccountRole ?? 'OWNER',
        googleLocationId: locId,
        locationResourceName: `accounts/${accId}/locations/${locId}`,
        googleTitle: hotel.name,
        googleStoreCode: hotel.hotelCode,
        googlePlaceId: params.googlePlaceId?.trim() || null,
        mapsUri: `https://www.google.com/maps/search/?api=1&query=${query}`,
        connectionStatus: 'CONNECTED',
        totalReviewCount: 0,
        averageRating: null,
        lastSyncedAt: null,
        lastSyncWatermark: null,
      };
      this.googleLocations.push(gloc);
    }

    this.appendAuditLog({
      actorUserId: params.actor.id,
      actorRoleSnapshot: params.actor.roles.join(','),
      action: 'HOTEL_CREATED',
      entityType: 'HOTEL',
      entityId: hotel.id,
      beforeData: null,
      afterData: {
        hotelCode: hotel.hotelCode,
        region: hotel.region,
        hubHotelId: hotel.hubHotelId,
        hasCoords: hotel.latitude !== null && hotel.longitude !== null,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    this.persistChanges();
    return { hotel, googleLocation: gloc };
  }

  public updateHotel(
    hotelId: string,
    params: {
      name?: string;
      region?: string;
      address?: string;
      latitude?: number | null;
      longitude?: number | null;
      hubHotelId?: string | null;
      status?: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';
      googleConnectionId?: string;
      googleAccountId?: string;
      googleAccountRole?: GoogleAccountRole;
      googleLocationId?: string;
      googlePlaceId?: string | null;
      actor: User;
    }
  ): { hotel: Hotel; googleLocation: GoogleLocation | null } {
    const hotel = this.hotels.find((h) => h.id === hotelId);
    if (!hotel) throw new Error('Không tìm thấy chi nhánh khách sạn');

    const before = {
      region: hotel.region,
      hubHotelId: hotel.hubHotelId,
      status: hotel.status,
      latitude: hotel.latitude,
      longitude: hotel.longitude,
    };

    if (params.name !== undefined && params.name.trim()) hotel.name = params.name.trim();
    if (params.region !== undefined && params.region.trim()) hotel.region = normalizeHubRegion(params.region);
    if (params.address !== undefined && params.address.trim()) hotel.address = params.address.trim();
    if (params.latitude !== undefined) hotel.latitude = toNullableNumber(params.latitude);
    if (params.longitude !== undefined) hotel.longitude = toNullableNumber(params.longitude);
    if (params.hubHotelId !== undefined) hotel.hubHotelId = params.hubHotelId ? params.hubHotelId.trim() : null;
    if (params.status && ['ACTIVE', 'INACTIVE', 'MAINTENANCE'].includes(params.status)) {
      hotel.status = params.status;
    }

    let gloc = this.googleLocations.find((l) => l.hotelId === hotel.id) ?? null;
    if (gloc) {
      gloc.googleTitle = hotel.name;
      if (params.googleConnectionId && this.googleConnections.some((c) => c.id === params.googleConnectionId)) {
        gloc.googleConnectionId = params.googleConnectionId;
      }
      if (params.googleAccountId && params.googleAccountId.trim()) {
        gloc.googleAccountId = params.googleAccountId.trim();
      }
      if (params.googleAccountRole && ['PRIMARY_OWNER', 'OWNER', 'MANAGER', 'UNKNOWN'].includes(params.googleAccountRole)) {
        gloc.googleAccountRole = params.googleAccountRole;
      }
      if (params.googleLocationId && params.googleLocationId.trim()) {
        gloc.googleLocationId = params.googleLocationId.trim();
      }
      gloc.locationResourceName = `accounts/${gloc.googleAccountId}/locations/${gloc.googleLocationId}`;
      if (params.googlePlaceId !== undefined) {
        gloc.googlePlaceId = params.googlePlaceId?.trim() || null;
      }
    } else if (params.googleConnectionId && params.googleLocationId?.trim()) {
      const conn = this.googleConnections.find((c) => c.id === params.googleConnectionId);
      const accId = params.googleAccountId?.trim() || conn?.googleAccountId || '';
      const locId = params.googleLocationId.trim();
      if (conn && accId && locId) {
        gloc = {
          id: `gloc-${locId}`,
          hotelId: hotel.id,
          googleConnectionId: conn.id,
          googleAccountId: accId,
          googleAccountRole: params.googleAccountRole ?? 'OWNER',
          googleLocationId: locId,
          locationResourceName: `accounts/${accId}/locations/${locId}`,
          googleTitle: hotel.name,
          googleStoreCode: hotel.hotelCode,
          googlePlaceId: params.googlePlaceId?.trim() || null,
          mapsUri: null,
          connectionStatus: 'CONNECTED',
          totalReviewCount: 0,
          averageRating: null,
          lastSyncedAt: null,
          lastSyncWatermark: null,
        };
        this.googleLocations.push(gloc);
      }
    }

    this.appendAuditLog({
      actorUserId: params.actor.id,
      actorRoleSnapshot: params.actor.roles.join(','),
      action: 'HOTEL_UPDATED',
      entityType: 'HOTEL',
      entityId: hotel.id,
      beforeData: before,
      afterData: {
        region: hotel.region,
        hubHotelId: hotel.hubHotelId,
        status: hotel.status,
        latitude: hotel.latitude,
        longitude: hotel.longitude,
        googleConnectionId: gloc?.googleConnectionId ?? null,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    this.persistChanges();
    return { hotel, googleLocation: gloc };
  }

  public async deleteHotel(
    hotelId: string,
    actor: User
  ): Promise<{ deletedHotelCode: string; deletedHotelName: string; remainingHotels: number }> {
    const idx = this.hotels.findIndex((h) => h.id === hotelId);
    if (idx < 0) throw new Error('Không tìm thấy chi nhánh khách sạn cần xóa');
    const target = this.hotels[idx];

    await this.flushDatabase();
    this.hotels.splice(idx, 1);

    const removedLocIds = new Set(
      this.googleLocations.filter((l) => l.hotelId === hotelId).map((l) => l.id)
    );
    this.googleLocations = this.googleLocations.filter((l) => l.hotelId !== hotelId);
    const removedRevIds = new Set(
      this.reviews
        .filter((r) => r.hotelId === hotelId || removedLocIds.has(r.googleLocationId))
        .map((r) => r.id)
    );
    this.reviews = this.reviews.filter((r) => !removedRevIds.has(r.id));
    this.rawPayloads = this.rawPayloads.filter((rp) => !removedLocIds.has(rp.googleLocationId));
    this.reviewRevisions = this.reviewRevisions.filter((rv) => !removedRevIds.has(rv.reviewId));
    this.reviewAnalyses = this.reviewAnalyses.filter((a) => !removedRevIds.has(a.reviewId));
    this.reviewTopics = this.reviewTopics.filter((t) => !removedRevIds.has(t.reviewId));
    this.syncJobs = this.syncJobs.filter((j) => !removedLocIds.has(j.googleLocationId));
    this.metricSnapshots = this.metricSnapshots.filter((s) => s.hotelId !== hotelId);

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'HOTEL_DELETED',
      entityType: 'HOTEL',
      entityId: target.id,
      beforeData: { hotelCode: target.hotelCode, name: target.name, hubHotelId: target.hubHotelId },
      afterData: { remainingHotels: this.hotels.length },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    if (this.pgRepo) {
      await this.pgRepo.deleteHotelById(hotelId, this);
    }

    return {
      deletedHotelCode: target.hotelCode,
      deletedHotelName: target.name,
      remainingHotels: this.hotels.length,
    };
  }

  public async clearAllHotels(actor: User): Promise<{ deletedHotels: number; deletedLocations: number }> {
    await this.flushDatabase();
    const deletedHotels = this.hotels.length;
    const deletedLocations = this.googleLocations.length;

    this.hotels = [];
    this.googleLocations = [];
    this.reviews = [];
    this.rawPayloads = [];
    this.reviewRevisions = [];
    this.reviewAnalyses = [];
    this.reviewTopics = [];
    this.syncJobs = [];
    this.metricSnapshots = [];

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'ALL_HOTELS_CLEARED',
      entityType: 'HOTEL',
      entityId: 'all',
      beforeData: { deletedHotels, deletedLocations },
      afterData: { remainingHotels: 0 },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    if (this.pgRepo) {
      await this.pgRepo.deleteAllHotels(this);
    }

    return { deletedHotels, deletedLocations };
  }

  public async reloadFromDatabase(actor: User): Promise<{
    hotels: number;
    googleLocations: number;
    reviews: number;
  }> {
    if (!this.pgRepo) {
      throw new Error('Hệ thống hiện không kết nối PostgreSQL để đọc lại dữ liệu.');
    }
    await this.pgRepo.loadIntoStore(this);
    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'DATABASE_RELOADED',
      entityType: 'SYSTEM',
      entityId: 'postgres',
      beforeData: null,
      afterData: {
        hotels: this.hotels.length,
        googleLocations: this.googleLocations.length,
        reviews: this.reviews.length,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    return {
      hotels: this.hotels.length,
      googleLocations: this.googleLocations.length,
      reviews: this.reviews.length,
    };
  }

  public syncBranchesFromHubList(
    incoming: IncomingHubBranch[],
    actor: User | null,
    meta?: { source?: 'HUB_API' | 'JSON_PAYLOAD'; sourceUrl?: string | null }
  ): HubBranchSyncResult {
    let skippedFallback = 0;
    let created = 0;
    let updated = 0;
    let unchanged = 0;
    const newBranches: HubBranchSyncResult['newBranches'] = [];

    for (const raw of incoming) {
      const rawName = String(raw.branchName ?? raw.branch_name ?? raw.name ?? '').trim();
      const rawCode = String(raw.code ?? raw.branchCode ?? raw.branch_code ?? '').trim().toUpperCase();
      const rawHubId = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
      const rawRegionVal =
        typeof raw.region === 'object' && raw.region !== null
          ? (raw.region.name ?? raw.region.title ?? '')
          : (raw.region ?? raw.regionName ?? raw.region_name ?? raw.area ?? raw.city ?? '');
      const rawIsActive =
        typeof raw.isActive === 'boolean'
          ? raw.isActive
          : typeof raw.is_active === 'boolean'
            ? raw.is_active
            : typeof raw.active === 'boolean'
              ? raw.active
              : undefined;

      const nameKey = normalizeTextKey(rawName);
      if (
        (!rawName && !rawCode) ||
        rawCode === 'OTHER' ||
        rawCode === 'KHAC' ||
        nameKey === 'khac' ||
        nameKey === 'other' ||
        nameKey === 'ha noi 01'
      ) {
        skippedFallback++;
        continue;
      }

      const code = rawCode || buildBranchCodeFromName(rawName);
      const displayBranchName = stripBrandPrefix(rawName || code);
      const brand = String(raw.brand ?? 'A25 Hotel').trim() || 'A25 Hotel';
      const fullName = rawName.toLowerCase().startsWith('a25')
        ? rawName
        : `${brand} - ${displayBranchName}`;
      const region = normalizeHubRegion(rawRegionVal);
      const defaultCitySuffix =
        region === 'Hà Nội' ? 'Hà Nội' : region === 'Hồ Chí Minh' ? 'TP. Hồ Chí Minh' : 'Việt Nam';
      const address = String(raw.address ?? '').trim() || `${displayBranchName}, ${defaultCitySuffix}`;
      const lat = toNullableNumber(raw.latitude);
      const lng = toNullableNumber(raw.longitude);
      const hubIdToStore = rawHubId || code;

      const existing = this.hotels.find(
        (h) =>
          (rawHubId && h.hubHotelId?.toLowerCase() === rawHubId.toLowerCase()) ||
          h.hotelCode.toLowerCase() === code.toLowerCase() ||
          (h.hubHotelId && h.hubHotelId.toLowerCase() === code.toLowerCase()) ||
          normalizeTextKey(stripBrandPrefix(h.name)) === normalizeTextKey(displayBranchName)
      );

      if (existing) {
        let changed = false;
        if (!existing.hubHotelId && hubIdToStore) {
          existing.hubHotelId = hubIdToStore;
          changed = true;
        }
        if (rawRegionVal && normalizeHubRegion(rawRegionVal) !== existing.region) {
          existing.region = normalizeHubRegion(rawRegionVal);
          changed = true;
        }
        if (raw.address && raw.address.trim().length > existing.address.length) {
          existing.address = raw.address.trim();
          changed = true;
        }
        if (lat !== null && existing.latitude === null) {
          existing.latitude = lat;
          changed = true;
        }
        if (lng !== null && existing.longitude === null) {
          existing.longitude = lng;
          changed = true;
        }
        if (typeof rawIsActive === 'boolean') {
          const nextStatus = rawIsActive ? 'ACTIVE' : 'INACTIVE';
          if (existing.status !== nextStatus) {
            existing.status = nextStatus;
            changed = true;
          }
        }
        if (changed) updated++;
        else unchanged++;
        continue;
      }

      const slug = code.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || crypto.randomUUID().slice(0, 6);
      const id = this.hotels.some((h) => h.id === `hotel-hub-${slug}`)
        ? `hotel-hub-${slug}-${crypto.randomUUID().slice(0, 4)}`
        : `hotel-hub-${slug}`;

      const hotel: Hotel = {
        id,
        hotelCode: code,
        name: fullName,
        region,
        address,
        latitude: lat,
        longitude: lng,
        hubHotelId: hubIdToStore,
        status: rawIsActive === false ? 'INACTIVE' : 'ACTIVE',
        createdAt: new Date().toISOString(),
      };
      this.hotels.push(hotel);

      created++;
      newBranches.push({ id: hotel.id, hotelCode: hotel.hotelCode, name: hotel.name, region: hotel.region });
    }

    const result: HubBranchSyncResult = {
      source: meta?.source ?? 'JSON_PAYLOAD',
      sourceUrl: meta?.sourceUrl ?? null,
      totalIncoming: incoming.length,
      skippedFallback,
      created,
      updated,
      unchanged,
      totalHotelsAfter: this.hotels.length,
      newBranches,
    };

    this.appendAuditLog({
      actorUserId: actor?.id ?? null,
      actorRoleSnapshot: actor ? actor.roles.join(',') : 'SYSTEM_SCHEDULER',
      action: 'HUB_BRANCHES_SYNCED',
      entityType: 'A25_HUB_INTEGRATION',
      entityId: 'branches',
      beforeData: null,
      afterData: {
        source: result.source,
        totalIncoming: result.totalIncoming,
        created: result.created,
        updated: result.updated,
        unchanged: result.unchanged,
        totalHotelsAfter: result.totalHotelsAfter,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    this.persistChanges();
    return result;
  }

  /**
   * BA Mục 3.1 & 3.2 — Upsert multi-account GoogleConnection after OAuth 2.0 callback
   */
  public upsertGoogleConnection(params: {
    connectionId: string;
    email: string;
    label: string;
    accountId?: string | null;
  }): GoogleConnection {
    let conn = this.googleConnections.find(
      (c) => c.id === params.connectionId || c.googleAccountEmail.toLowerCase() === params.email.toLowerCase()
    );
    const now = new Date().toISOString();
    if (!conn) {
      conn = {
        id: params.connectionId,
        label: params.label,
        googleAccountEmail: params.email,
        googleAccountId: params.accountId ?? null,
        oauthSecretRef: `pg://app_settings/google_oauth_config/${params.connectionId}`,
        scopes: 'https://www.googleapis.com/auth/business.manage',
        status: 'ACTIVE',
        lastTokenRefreshAt: now,
        createdAt: now,
      };
      this.googleConnections.unshift(conn);
    } else {
      conn.label = params.label || conn.label;
      conn.googleAccountEmail = params.email;
      if (params.accountId) conn.googleAccountId = params.accountId;
      conn.status = 'ACTIVE';
      conn.lastTokenRefreshAt = now;
    }
    this.persistChanges();
    return conn;
  }

  /**
   * BA Mục 3.1 & Bước 2 Mục 4 — Quét địa điểm theo TỪNG tài khoản Google OAuth (Multi-account)
   */
  public async discoverLocationsForConnection(
    connectionId: string,
    actor: User
  ): Promise<{
    connectionId: string;
    accountsFound: number;
    locationsDiscovered: number;
    newHotelsCreated: number;
    mappedToExistingHotels: number;
    skippedClosedPermanently: number;
  }> {
    const conn = this.googleConnections.find((c) => c.id === connectionId);
    if (!conn) throw new Error(`Không tìm thấy kết nối Google "${connectionId}"`);

    const adapter = this.getActiveAdapter();
    const accounts = await adapter.listAccounts(connectionId);
    let locationsDiscovered = 0;
    let newHotelsCreated = 0;
    let mappedToExistingHotels = 0;
    let skippedClosedPermanently = 0;

    if (accounts.length > 0 && !conn.googleAccountId) {
      conn.googleAccountId = accounts[0].accountId;
    }

    const findMatchingHotel = (loc: {
      title: string;
      storeCode?: string;
      address: string;
    }): Hotel | undefined => {
      // 1. Exact storeCode match (when Google storeCode matches A25 hotelCode or Hub ID)
      if (loc.storeCode) {
        const sc = loc.storeCode.trim().toLowerCase();
        const byCode = this.hotels.find(
          (h) =>
            h.hotelCode.toLowerCase() === sc ||
            (h.hubHotelId && h.hubHotelId.toLowerCase() === sc)
        );
        if (byCode) return byCode;
      }

      // 2. Normalized full title match ("A25 Hotel - 109 Trúc Bạch")
      const locFullKey = normalizeTextKey(loc.title);
      if (locFullKey) {
        const byFull = this.hotels.find((h) => normalizeTextKey(h.name) === locFullKey);
        if (byFull) return byFull;
      }

      // 3. Normalized branch core name match ("19 cha ca" matches "A25 Premium Hotel - 19 Chả Cá" <-> "19-CHA-CA")
      const locCoreKey = normalizeBranchCoreKey(loc.title);
      if (locCoreKey && locCoreKey.length >= 3) {
        const byCore = this.hotels.find(
          (h) =>
            normalizeBranchCoreKey(h.name) === locCoreKey ||
            normalizeTextKey(h.hotelCode) === locCoreKey
        );
        if (byCore) return byCore;

        // 4. Unique containment match on branch core name or address (e.g. "109 truc bach" in street address)
        const candidates = this.hotels.filter((h) => {
          const hCore = normalizeBranchCoreKey(h.name);
          const hAddr = normalizeTextKey(h.address);
          return (
            (hCore.length >= 4 && (locCoreKey.includes(hCore) || hCore.includes(locCoreKey))) ||
            (hAddr.length >= 6 && hAddr.includes(locCoreKey))
          );
        });
        if (candidates.length === 1) return candidates[0];
      }

      return undefined;
    };

    for (const acc of accounts) {
      const locs = await adapter.listLocations(connectionId, acc.accountId);
      for (const loc of locs) {
        if (loc.openStatus === 'CLOSED_PERMANENTLY') {
          skippedClosedPermanently++;
          continue;
        }
        locationsDiscovered++;
        let existingGloc = this.googleLocations.find((g) => g.locationResourceName === loc.name);

        if (!existingGloc) {
          let hotel = findMatchingHotel(loc);

          if (hotel) {
            mappedToExistingHotels++;
            if (loc.latitude && hotel.latitude === null) hotel.latitude = loc.latitude;
            if (loc.longitude && hotel.longitude === null) hotel.longitude = loc.longitude;
          } else {
            const newCode =
              loc.storeCode && !/^\d{12,}$/.test(loc.storeCode)
                ? loc.storeCode
                : buildBranchCodeFromName(stripBrandPrefix(loc.title)) || `GBP-${loc.locationId.slice(-6).toUpperCase()}`;
            hotel = {
              id: `hotel-gbp-${loc.locationId}`,
              hotelCode: newCode,
              name: loc.title,
              region: acc.accountName?.toLowerCase().includes('ho chi minh')
                ? 'Hồ Chí Minh'
                : acc.accountName?.toLowerCase().includes('hà nội') || acc.accountName?.toLowerCase().includes('ha noi')
                  ? 'Hà Nội'
                  : 'Cơ sở lẻ',
              address: loc.address,
              latitude: loc.latitude ?? null,
              longitude: loc.longitude ?? null,
              hubHotelId: null,
              status: loc.openStatus === 'CLOSED_TEMPORARILY' ? 'MAINTENANCE' : 'ACTIVE',
              createdAt: new Date().toISOString(),
            };
            this.hotels.unshift(hotel);
            newHotelsCreated++;
          }

          existingGloc = {
            id: `gloc-${loc.locationId}`,
            hotelId: hotel.id,
            googleConnectionId: conn.id,
            googleAccountId: loc.accountId,
            googleAccountRole: 'OWNER',
            googleLocationId: loc.locationId,
            locationResourceName: loc.name,
            googleTitle: loc.title,
            googleStoreCode: loc.storeCode ?? null,
            googlePlaceId: loc.placeId ?? null,
            mapsUri: loc.mapsUri ?? null,
            connectionStatus: loc.isVerified ? 'CONNECTED' : 'UNVERIFIED',
            totalReviewCount: 0,
            averageRating: null,
            lastSyncedAt: null,
            lastSyncWatermark: null,
          };
          this.googleLocations.unshift(existingGloc);
        } else {
          existingGloc.googleConnectionId = conn.id;
          existingGloc.googleTitle = loc.title;
          existingGloc.googleStoreCode = loc.storeCode ?? existingGloc.googleStoreCode;
          existingGloc.connectionStatus = loc.isVerified ? 'CONNECTED' : 'UNVERIFIED';
          if (!existingGloc.hotelId) {
            const matched = findMatchingHotel(loc);
            if (matched) {
              existingGloc.hotelId = matched.id;
              mappedToExistingHotels++;
            }
          }
        }
      }
    }

    conn.status = 'ACTIVE';
    conn.lastTokenRefreshAt = new Date().toISOString();

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'GOOGLE_LOCATIONS_DISCOVERED',
      entityType: 'GOOGLE_CONNECTION',
      entityId: connectionId,
      beforeData: null,
      afterData: {
        mode: 'REAL',
        accountsFound: accounts.length,
        locationsDiscovered,
        mappedToExistingHotels,
        newHotelsCreated,
        skippedClosedPermanently,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });

    this.persistChanges();
    return {
      connectionId,
      accountsFound: accounts.length,
      locationsDiscovered,
      newHotelsCreated,
      mappedToExistingHotels,
      skippedClosedPermanently,
    };
  }

  public getLatestAnalysis(reviewId: string): ReviewAnalysis | undefined {
    return this.reviewAnalyses.find((a) => a.reviewId === reviewId && a.isLatest);
  }

  public getActiveTopics(reviewId: string): ReviewTopic[] {
    return this.reviewTopics.filter((t) => t.reviewId === reviewId && t.isActive);
  }

  private computeExpiryIso(fromIso: string): string | null {
    if (this.policy.allowLongTermStorage) return null;
    const days = Math.min(30, Math.max(1, this.policy.retentionDays || 30));
    return addDays(fromIso, days);
  }

  /**
   * BA Mục 6.1 [1] — Sync 1 location via accounts.locations.reviews.list (pageSize=50, full pagination)
   * Respects Google Policy Gate for raw_review_payloads, TTL expiry, revision history & AI!
   */
  public async syncLocationReviews(
    googleLocationId: string,
    triggerType: 'SCHEDULED' | 'MANUAL' | 'PUBSUB',
    actor: User | null,
    options?: { incremental?: boolean; maxRetries?: number }
  ): Promise<SyncJob> {
    const gloc = this.googleLocations.find((l) => l.id === googleLocationId);
    if (!gloc) throw new Error(`Không tìm thấy GoogleLocation: ${googleLocationId}`);

    const hotel = this.hotels.find((h) => h.id === gloc.hotelId);
    const job: SyncJob = {
      id: `sync-${crypto.randomUUID().slice(0, 8)}`,
      googleLocationId: gloc.id,
      apiMethod: 'LIST_REVIEWS',
      triggerType,
      status: 'RUNNING',
      pagesFetched: 0,
      fetchedCount: 0,
      insertedCount: 0,
      updatedCount: 0,
      errorLog: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.syncJobs.unshift(job);

    const maxRetries = options?.maxRetries ?? 2;
    const incremental = options?.incremental ?? false;
    const watermarkMs =
      incremental && gloc.lastSyncWatermark
        ? new Date(gloc.lastSyncWatermark).getTime() - 15 * 60 * 1000
        : null;

    try {
      let pageToken: string | undefined = undefined;
      let highestUpdateIso = gloc.lastSyncWatermark;
      let stopEarly = false;

      do {
        const activeAdapter = this.getActiveAdapter();
        const res = await this.callWithBackoff(
          () =>
            activeAdapter.listReviews({
              connectionId: gloc.googleConnectionId,
              locationResourceName: gloc.locationResourceName,
              pageSize: 50,
              pageToken,
              orderBy: 'updateTime desc',
            }),
          maxRetries
        );

        job.pagesFetched += 1;
        job.fetchedCount += res.reviews.length;
        gloc.totalReviewCount = res.totalReviewCount;
        gloc.averageRating = res.averageRating;
        gloc.connectionStatus = 'CONNECTED';

        // Store verbatim Raw JSON payload ONLY when Google Policy Gate allowRawPayloadStorage = true
        if (this.policy.allowRawPayloadStorage) {
          const fetchedAt = new Date().toISOString();
          this.rawPayloads.unshift({
            id: `raw-${crypto.randomUUID().slice(0, 10)}`,
            syncJobId: job.id,
            googleLocationId: gloc.id,
            locationResourceName: gloc.locationResourceName,
            apiMethod: 'LIST_REVIEWS',
            pageNumber: job.pagesFetched,
            pageToken: pageToken ?? null,
            nextPageToken: res.nextPageToken ?? null,
            httpStatus: res.httpStatus,
            reviewCount: res.reviews.length,
            rawPayload: res.rawPayload,
            fetchedAt,
            expiresAt: this.computeExpiryIso(fetchedAt),
          });
          if (this.rawPayloads.length > 300) this.rawPayloads.length = 300;
        }

        for (const raw of res.reviews) {
          if (!highestUpdateIso || new Date(raw.updateTime) > new Date(highestUpdateIso)) {
            highestUpdateIso = raw.updateTime;
          }
          const outcome = this.upsertReviewFromGbp(gloc, hotel?.name ?? gloc.googleTitle, raw);
          if (outcome === 'INSERTED') job.insertedCount += 1;
          else if (outcome === 'UPDATED') job.updatedCount += 1;

          if (watermarkMs !== null && new Date(raw.updateTime).getTime() < watermarkMs) {
            stopEarly = true;
          }
        }

        pageToken = stopEarly ? undefined : res.nextPageToken;
      } while (pageToken);

      const now = new Date().toISOString();
      gloc.lastSyncedAt = now;
      if (highestUpdateIso) gloc.lastSyncWatermark = highestUpdateIso;
      if (this.policy.allowHistoricalMetrics) {
        this.captureLocationMetricSnapshot(gloc);
      }
      job.status = 'SUCCESS';
      job.finishedAt = now;

      this.appendAuditLog({
        actorUserId: actor?.id ?? null,
        actorRoleSnapshot: actor ? actor.roles.join(',') : 'SYSTEM_SCHEDULER',
        action: 'GOOGLE_REVIEWS_SYNCED',
        entityType: 'GOOGLE_LOCATION',
        entityId: gloc.id,
        beforeData: null,
        afterData: {
          apiMethod: 'LIST_REVIEWS',
          triggerType,
          pagesFetched: job.pagesFetched,
          fetchedCount: job.fetchedCount,
          insertedCount: job.insertedCount,
          updatedCount: job.updatedCount,
          rawPayloadSaved: this.policy.allowRawPayloadStorage,
          aiExecuted: this.policy.allowAiProcessing,
        },
        status: 'SUCCESS',
        errorDetail: null,
        ipAddress: '127.0.0.1',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      job.status = 'FAILED';
      job.errorLog = message;
      job.finishedAt = new Date().toISOString();

      if (err instanceof GbpApiError && (err.statusCode === 401 || err.statusCode === 403)) {
        gloc.connectionStatus = 'AUTH_ERROR';
        const conn = this.googleConnections.find((c) => c.id === gloc.googleConnectionId);
        if (conn) conn.status = 'TOKEN_EXPIRED';
        await this.raiseOperationalAlert({
          category: 'OAUTH_ERROR',
          severity: 'CRITICAL',
          title: `Lỗi xác thực Google OAuth (${err.statusCode})`,
          message: `Địa điểm ${gloc.googleTitle} (${gloc.googleLocationId}) bị từ chối truy cập Google API: ${message}`,
          entityRef: gloc.id,
        });
      } else if (err instanceof GbpApiError && err.statusCode === 429) {
        await this.raiseOperationalAlert({
          category: 'QUOTA_ZERO_OR_429',
          severity: 'CRITICAL',
          title: 'Vượt giới hạn Quota Google API (HTTP 429 / 0 QPM)',
          message: `Địa điểm ${gloc.googleTitle}: ${message}`,
          entityRef: gloc.id,
        });
      } else {
        await this.raiseOperationalAlert({
          category: 'SYNC_FAILED',
          severity: 'WARNING',
          title: `Đồng bộ Google thất bại (${gloc.googleStoreCode || gloc.googleLocationId})`,
          message,
          entityRef: gloc.id,
        });
      }

      this.appendAuditLog({
        actorUserId: actor?.id ?? null,
        actorRoleSnapshot: actor ? actor.roles.join(',') : 'SYSTEM_SCHEDULER',
        action: 'GOOGLE_REVIEWS_SYNC_FAILED',
        entityType: 'GOOGLE_LOCATION',
        entityId: gloc.id,
        beforeData: null,
        afterData: { apiMethod: 'LIST_REVIEWS', triggerType, pagesFetched: job.pagesFetched },
        status: 'FAILURE',
        errorDetail: message,
        ipAddress: '127.0.0.1',
      });
    }

    this.persistChanges();
    return job;
  }

  /**
   * BA Mục 6.1 [2] — Batch sync using Google Business Profile batchGetReviews (up to 50 locations/request),
   * grouped cleanly by (googleConnectionId, googleAccountId) to support multi-account OAuth 2.0!
   */
  public async syncBatchReviews(params: {
    hotelIds?: string[];
    triggerType: 'SCHEDULED' | 'MANUAL';
    actor: User | null;
    maxRetries?: number;
  }): Promise<{
    totalLocations: number;
    batchApiCalls: number;
    fetchedCount: number;
    insertedCount: number;
    updatedCount: number;
    errorCount: number;
    jobs: SyncJob[];
  }> {
    const activeHotels = this.hotels.filter(
      (h) => h.status === 'ACTIVE' && (!params.hotelIds || params.hotelIds.length === 0 || params.hotelIds.includes(h.id))
    );
    const targetHotelIds = new Set(activeHotels.map((h) => h.id));
    const locs = this.googleLocations.filter((l) => l.hotelId && targetHotelIds.has(l.hotelId));

    // Group locations by (googleConnectionId + googleAccountId)
    const groups = new Map<string, { connectionId: string; accountId: string; locs: GoogleLocation[] }>();
    for (const l of locs) {
      const key = `${l.googleConnectionId}::${l.googleAccountId}`;
      const existing = groups.get(key) ?? {
        connectionId: l.googleConnectionId,
        accountId: l.googleAccountId,
        locs: [],
      };
      existing.locs.push(l);
      groups.set(key, existing);
    }

    const activeAdapter = this.getActiveAdapter();
    const maxRetries = params.maxRetries ?? 2;
    let batchApiCalls = 0;
    let fetchedCount = 0;
    let insertedCount = 0;
    let updatedCount = 0;
    let errorCount = 0;
    const jobs: SyncJob[] = [];

    for (const group of groups.values()) {
      // Chunk into batches of max 50 locations per Google batchGetReviews limit
      for (let i = 0; i < group.locs.length; i += 50) {
        const chunk = group.locs.slice(i, i + 50);
        const locByName = new Map(chunk.map((l) => [l.locationResourceName, l]));
        const anchorLoc = chunk[0];
        const job: SyncJob = {
          id: `bsync-${crypto.randomUUID().slice(0, 8)}`,
          googleLocationId: anchorLoc.id,
          apiMethod: 'BATCH_GET_REVIEWS',
          triggerType: params.triggerType,
          status: 'RUNNING',
          pagesFetched: 0,
          fetchedCount: 0,
          insertedCount: 0,
          updatedCount: 0,
          errorLog: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
        };
        this.syncJobs.unshift(job);
        jobs.push(job);

        try {
          let pageToken: string | undefined;
          do {
            const res = await this.callWithBackoff(
              () =>
                activeAdapter.batchGetReviews({
                  connectionId: group.connectionId,
                  accountId: group.accountId,
                  locationNames: chunk.map((l) => l.locationResourceName),
                  pageSize: 50,
                  pageToken,
                }),
              maxRetries
            );
            batchApiCalls++;
            job.pagesFetched++;
            job.fetchedCount += res.locationReviews.length;
            fetchedCount += res.locationReviews.length;

            if (this.policy.allowRawPayloadStorage) {
              const fetchedAt = new Date().toISOString();
              this.rawPayloads.unshift({
                id: `raw-${crypto.randomUUID().slice(0, 10)}`,
                syncJobId: job.id,
                googleLocationId: anchorLoc.id,
                locationResourceName: `accounts/${group.accountId}/locations:batchGetReviews(${chunk.length})`,
                apiMethod: 'BATCH_GET_REVIEWS',
                pageNumber: job.pagesFetched,
                pageToken: pageToken ?? null,
                nextPageToken: res.nextPageToken ?? null,
                httpStatus: res.httpStatus,
                reviewCount: res.locationReviews.length,
                rawPayload: res.rawPayload,
                fetchedAt,
                expiresAt: this.computeExpiryIso(fetchedAt),
              });
              if (this.rawPayloads.length > 300) this.rawPayloads.length = 300;
            }

            const now = new Date().toISOString();
            for (const item of res.locationReviews) {
              const matchedLoc = locByName.get(item.locationName) ?? anchorLoc;
              const hotel = this.hotels.find((h) => h.id === matchedLoc.hotelId);
              const outcome = this.upsertReviewFromGbp(
                matchedLoc,
                hotel?.name ?? matchedLoc.googleTitle,
                item.review
              );
              if (outcome === 'INSERTED') {
                job.insertedCount++;
                insertedCount++;
              } else if (outcome === 'UPDATED') {
                job.updatedCount++;
                updatedCount++;
              }
              matchedLoc.lastSyncedAt = now;
              matchedLoc.connectionStatus = 'CONNECTED';
            }

            pageToken = res.nextPageToken;
          } while (pageToken);

          // Update aggregate review counts on each synced location
          const finishedNow = new Date().toISOString();
          for (const l of chunk) {
            const locRevs = this.reviews.filter((r) => r.googleLocationId === l.id);
            l.totalReviewCount = Math.max(l.totalReviewCount, locRevs.length);
            const rated = locRevs.map((r) => r.starRating).filter((n): n is number => n !== null);
            if (rated.length > 0) {
              l.averageRating = Number((rated.reduce((a, b) => a + b, 0) / rated.length).toFixed(2));
            }
            l.lastSyncedAt = finishedNow;
            if (this.policy.allowHistoricalMetrics) {
              this.captureLocationMetricSnapshot(l);
            }
          }

          job.status = 'SUCCESS';
          job.finishedAt = finishedNow;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          job.status = 'FAILED';
          job.errorLog = msg;
          job.finishedAt = new Date().toISOString();
          errorCount++;
          if (err instanceof GbpApiError && (err.statusCode === 401 || err.statusCode === 403)) {
            for (const l of chunk) l.connectionStatus = 'AUTH_ERROR';
            const conn = this.googleConnections.find((c) => c.id === group.connectionId);
            if (conn) conn.status = 'TOKEN_EXPIRED';
            await this.raiseOperationalAlert({
              category: 'OAUTH_ERROR',
              severity: 'CRITICAL',
              title: `Lỗi OAuth khi chạy batchGetReviews (${err.statusCode})`,
              message: `Tài khoản ${group.accountId} (${chunk.length} địa điểm): ${msg}`,
              entityRef: group.connectionId,
            });
          } else if (err instanceof GbpApiError && err.statusCode === 429) {
            await this.raiseOperationalAlert({
              category: 'QUOTA_ZERO_OR_429',
              severity: 'CRITICAL',
              title: 'Quota Google API = 0 QPM hoặc HTTP 429 khi chạy lô',
              message: `Tài khoản ${group.accountId} (${chunk.length} địa điểm): ${msg}`,
              entityRef: group.connectionId,
            });
          } else {
            await this.raiseOperationalAlert({
              category: 'SYNC_FAILED',
              severity: 'WARNING',
              title: `Lô batchGetReviews gặp lỗi (${chunk.length} địa điểm)`,
              message: msg,
              entityRef: group.connectionId,
            });
          }
        }
      }
    }

    this.appendAuditLog({
      actorUserId: params.actor?.id ?? null,
      actorRoleSnapshot: params.actor ? params.actor.roles.join(',') : 'SYSTEM_SCHEDULER',
      action: 'GOOGLE_BATCH_REVIEWS_SYNCED',
      entityType: 'GOOGLE_CONNECTION',
      entityId: 'batchGetReviews',
      beforeData: null,
      afterData: {
        triggerType: params.triggerType,
        totalLocations: locs.length,
        batchApiCalls,
        fetchedCount,
        insertedCount,
        updatedCount,
        errorCount,
      },
      status: errorCount > 0 && insertedCount === 0 && fetchedCount === 0 ? 'FAILURE' : 'SUCCESS',
      errorDetail: errorCount > 0 ? `${errorCount} lô batchGetReviews gặp lỗi` : null,
      ipAddress: '127.0.0.1',
    });

    this.persistChanges();
    return {
      totalLocations: locs.length,
      batchApiCalls,
      fetchedCount,
      insertedCount,
      updatedCount,
      errorCount,
      jobs,
    };
  }

  private async callWithBackoff<T>(fn: () => Promise<T>, maxRetries: number): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await fn();
      } catch (err) {
        const retryable = err instanceof GbpApiError && (err.statusCode === 429 || err.statusCode >= 500);
        if (!retryable || attempt >= maxRetries) throw err;
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
      }
    }
  }

  private upsertReviewFromGbp(
    gloc: GoogleLocation,
    hotelName: string,
    raw: GbpReview
  ): 'INSERTED' | 'UPDATED' | 'UNCHANGED' {
    const now = new Date().toISOString();
    const starNum = STAR_ENUM_MAP[raw.starRating] ?? null;
    const rawComment = raw.comment ?? null;
    const { normalized, detectedLanguage } = normalizeGoogleComment(rawComment);
    const contentHash = sha256(`${starNum ?? ''}|${rawComment ?? ''}`);
    const isRatingOnly = !normalized;
    const expiry = this.computeExpiryIso(now);

    const existing = this.reviews.find(
      (r) =>
        r.googleReviewName === raw.name ||
        (r.googleLocationId === gloc.id && r.googleReviewId === raw.reviewId)
    );

    if (!existing) {
      const review: Review = {
        id: `rev-${crypto.randomUUID().slice(0, 8)}`,
        googleLocationId: gloc.id,
        hotelId: gloc.hotelId,
        googleReviewId: raw.reviewId,
        googleReviewName: raw.name,
        reviewerDisplayName: raw.reviewer?.isAnonymous
          ? 'Ẩn danh'
          : raw.reviewer?.displayName || 'Người dùng Google',
        reviewerProfilePhotoUrl: raw.reviewer?.profilePhotoUrl ?? null,
        reviewerIsAnonymous: Boolean(raw.reviewer?.isAnonymous),
        starRating: starNum,
        rawComment,
        normalizedComment: normalized,
        detectedLanguage,
        isRatingOnly,
        googleCreateTime: raw.createTime,
        googleUpdateTime: raw.updateTime,
        contentHash,
        googleReplyComment: raw.reviewReply?.comment ?? null,
        googleReplyUpdateTime: raw.reviewReply?.updateTime ?? null,
        googleReviewState: 'ACTIVE',
        googleReplyState: raw.reviewReply ? 'REPLIED_EXTERNALLY' : 'NO_REPLY',
        lastSyncedAt: now,
        googleCacheExpiresAt: expiry,
        createdAt: now,
        updatedAt: now,
      };
      this.reviews.push(review);
      if (this.policy.allowAiProcessing) {
        this.runAiAnalysisForReview(review, hotelName);
      }
      return 'INSERTED';
    }

    let changed = false;
    const contentChanged =
      existing.contentHash !== contentHash ||
      new Date(raw.updateTime).getTime() > new Date(existing.googleUpdateTime).getTime();

    if (contentChanged) {
      // BA Mục 7.1 — Only save revision history when Google Policy allowRevisionHistory = true
      if (this.policy.allowRevisionHistory) {
        const revCount = this.reviewRevisions.filter((h) => h.reviewId === existing.id).length;
        this.reviewRevisions.unshift({
          id: `revhist-${crypto.randomUUID().slice(0, 8)}`,
          reviewId: existing.id,
          revisionNumber: revCount + 1,
          previousStarRating: existing.starRating,
          previousComment: existing.rawComment,
          previousGoogleUpdateTime: existing.googleUpdateTime,
          detectedAt: now,
        });
      }

      existing.starRating = starNum;
      existing.rawComment = rawComment;
      existing.normalizedComment = normalized;
      existing.detectedLanguage = detectedLanguage;
      existing.isRatingOnly = isRatingOnly;
      existing.googleUpdateTime = raw.updateTime;
      existing.contentHash = contentHash;
      existing.googleReviewState = 'EDITED_BY_CUSTOMER';
      if (this.policy.allowAiProcessing) {
        this.runAiAnalysisForReview(existing, hotelName);
      }
      changed = true;
    }

    if (raw.reviewReply && raw.reviewReply.comment !== existing.googleReplyComment) {
      existing.googleReplyComment = raw.reviewReply.comment;
      existing.googleReplyUpdateTime = raw.reviewReply.updateTime;
      existing.googleReplyState = 'REPLIED_EXTERNALLY';
      changed = true;
    }

    existing.lastSyncedAt = now;
    existing.googleCacheExpiresAt = expiry;
    existing.updatedAt = now;
    return changed ? 'UPDATED' : 'UNCHANGED';
  }

  private runAiAnalysisForReview(review: Review, hotelName: string) {
    const prevLatest = this.reviewAnalyses.filter((a) => a.reviewId === review.id);
    const nextVersion = prevLatest.length + 1;
    for (const old of prevLatest) old.isLatest = false;

    const result = analyzeReviewWithAi({
      hotelName,
      reviewerName: review.reviewerDisplayName,
      starRating: review.starRating,
      rawComment: review.rawComment,
    });

    const analysis: ReviewAnalysis = {
      id: `ai-${crypto.randomUUID().slice(0, 8)}`,
      reviewId: review.id,
      analysisVersion: nextVersion,
      isLatest: true,
      analysisStatus: result.analysisStatus,
      aiProvider: 'A25_CONNECTOR_AI',
      aiModel: 'a25-nlp-v1',
      promptVersion: 'v1.0-non-accusatory',
      aiSentiment: result.sentiment,
      aiSeverity: result.severity,
      aiPriority: result.priority,
      aiSummaryVi: result.summaryVi,
      aiExtractedIssues: result.extractedIssues,
      aiSuggestedAction: result.suggestedAction,
      aiSuggestedReply: result.suggestedReply,
      aiConfidenceScore: result.confidenceScore,
      createdAt: new Date().toISOString(),
    };
    this.reviewAnalyses.unshift(analysis);

    for (const rt of this.reviewTopics) {
      if (rt.reviewId === review.id) rt.isActive = false;
    }
    for (const t of result.topics) {
      const cat = this.topicCatalog.find((c) => c.id === t.topicId);
      if (!cat) continue;
      this.reviewTopics.push({
        id: `rt-${crypto.randomUUID().slice(0, 8)}`,
        reviewId: review.id,
        reviewAnalysisId: analysis.id,
        topicId: cat.id,
        topicSentiment: t.topicSentiment,
        source: 'AI',
        isActive: true,
        evidenceSnippet: t.evidenceSnippet,
        createdAt: new Date().toISOString(),
      });
    }
  }

  // ============================================================================
  // BA Mục 2.1 #7 & Mục 4 Bước 7 — Operational Alerting
  // ============================================================================
  public async raiseOperationalAlert(params: {
    category: AlertCategory;
    severity: 'WARNING' | 'CRITICAL';
    title: string;
    message: string;
    entityRef?: string | null;
  }): Promise<OperationalAlert> {
    const alert = await this.alerts.dispatchAlert(params);
    this.operationalAlerts.unshift(alert);
    if (this.operationalAlerts.length > 200) this.operationalAlerts.length = 200;
    this.persistChanges();
    return alert;
  }

  public acknowledgeAlert(alertId: string, actor: User): OperationalAlert {
    const alert = this.operationalAlerts.find((a) => a.id === alertId);
    if (!alert) throw new Error(`Không tìm thấy cảnh báo "${alertId}"`);
    alert.status = 'ACKNOWLEDGED';
    alert.acknowledgedAt = new Date().toISOString();
    alert.acknowledgedBy = actor.fullName;

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'OPERATIONAL_ALERT_ACKNOWLEDGED',
      entityType: 'OPERATIONAL_ALERT',
      entityId: alert.id,
      beforeData: { status: 'OPEN' },
      afterData: { status: 'ACKNOWLEDGED', category: alert.category },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    this.persistChanges();
    return alert;
  }

  // ============================================================================
  // BA Mục 3.1, 6.2 & Phụ lục 1C — Test Location Access & Detect Quota 0 QPM
  // ============================================================================
  public async testLocationAccessAndQuota(
    hotelId: string,
    actor: User
  ): Promise<{
    hotelId: string;
    hotelCode: string;
    googleLocationId: string;
    locationResourceName: string;
    googleAccountRole: GoogleAccountRole;
    mode: 'REAL';
    accessOk: boolean;
    quotaStatus: 'OK' | 'QUOTA_ZERO_OR_EXCEEDED' | 'AUTH_ERROR' | 'ERROR';
    httpStatus: number;
    sampleReviewCount: number;
    totalReviewCount: number | null;
    averageRating: number | null;
    diagnosticMessage: string;
    checkedAt: string;
  }> {
    const hotel = this.hotels.find((h) => h.id === hotelId);
    if (!hotel) throw new Error('Không tìm thấy chi nhánh khách sạn');
    const gloc = this.googleLocations.find((l) => l.hotelId === hotel.id);
    if (!gloc) throw new Error('Chi nhánh chưa gắn Google Location ID');

    const adapter = this.getActiveAdapter();
    const checkedAt = new Date().toISOString();
    const mode = this.googleAuth.getMode();

    try {
      const res = await adapter.listReviews({
        connectionId: gloc.googleConnectionId,
        locationResourceName: gloc.locationResourceName,
        pageSize: 1,
      });
      gloc.connectionStatus = 'CONNECTED';
      this.appendAuditLog({
        actorUserId: actor.id,
        actorRoleSnapshot: actor.roles.join(','),
        action: 'GOOGLE_LOCATION_ACCESS_TESTED',
        entityType: 'GOOGLE_LOCATION',
        entityId: gloc.id,
        beforeData: null,
        afterData: {
          mode,
          accessOk: true,
          quotaStatus: 'OK',
          httpStatus: res.httpStatus,
          googleAccountRole: gloc.googleAccountRole,
        },
        status: 'SUCCESS',
        errorDetail: null,
        ipAddress: '127.0.0.1',
      });
      this.persistChanges();
      return {
        hotelId: hotel.id,
        hotelCode: hotel.hotelCode,
        googleLocationId: gloc.googleLocationId,
        locationResourceName: gloc.locationResourceName,
        googleAccountRole: gloc.googleAccountRole,
        mode,
        accessOk: true,
        quotaStatus: 'OK',
        httpStatus: res.httpStatus,
        sampleReviewCount: res.reviews.length,
        totalReviewCount: res.totalReviewCount ?? null,
        averageRating: res.averageRating ?? null,
        diagnosticMessage: `Truy cập hợp lệ (${gloc.googleAccountRole}) — Quota hoạt động bình thường.`,
        checkedAt,
      };
    } catch (err) {
      const statusCode = err instanceof GbpApiError ? err.statusCode : 500;
      const rawMsg = err instanceof Error ? err.message : String(err);
      let quotaStatus: 'QUOTA_ZERO_OR_EXCEEDED' | 'AUTH_ERROR' | 'ERROR' = 'ERROR';
      let diagnosticMessage = rawMsg;

      if (statusCode === 429) {
        quotaStatus = 'QUOTA_ZERO_OR_EXCEEDED';
        diagnosticMessage =
          'HTTP 429 — Quota đang ở mức 0 QPM (chưa được Google duyệt Basic API Access) hoặc vượt giới hạn gọi API.';
        await this.raiseOperationalAlert({
          category: 'QUOTA_ZERO_OR_429',
          severity: 'CRITICAL',
          title: `Phát hiện Quota 0 QPM / HTTP 429 (${hotel.hotelCode})`,
          message: diagnosticMessage,
          entityRef: gloc.id,
        });
      } else if (statusCode === 401 || statusCode === 403) {
        quotaStatus = 'AUTH_ERROR';
        gloc.connectionStatus = 'AUTH_ERROR';
        diagnosticMessage = `HTTP ${statusCode} — Tài khoản Google chưa có quyền Owner/Manager trên hồ sơ này hoặc OAuth Token đã hết hạn.`;
        await this.raiseOperationalAlert({
          category: 'OAUTH_ERROR',
          severity: 'CRITICAL',
          title: `Lỗi quyền truy cập Google Location (${hotel.hotelCode})`,
          message: diagnosticMessage,
          entityRef: gloc.id,
        });
      }

      this.appendAuditLog({
        actorUserId: actor.id,
        actorRoleSnapshot: actor.roles.join(','),
        action: 'GOOGLE_LOCATION_ACCESS_TESTED',
        entityType: 'GOOGLE_LOCATION',
        entityId: gloc.id,
        beforeData: null,
        afterData: { mode, accessOk: false, quotaStatus, httpStatus: statusCode },
        status: 'FAILURE',
        errorDetail: diagnosticMessage,
        ipAddress: '127.0.0.1',
      });
      this.persistChanges();

      return {
        hotelId: hotel.id,
        hotelCode: hotel.hotelCode,
        googleLocationId: gloc.googleLocationId,
        locationResourceName: gloc.locationResourceName,
        googleAccountRole: gloc.googleAccountRole,
        mode,
        accessOk: false,
        quotaStatus,
        httpStatus: statusCode,
        sampleReviewCount: 0,
        totalReviewCount: null,
        averageRating: null,
        diagnosticMessage,
        checkedAt,
      };
    }
  }

  // ============================================================================
  // BA Mục 5.2, 6.4, F06 — Historical Metrics Snapshot & Programmatic F06 Stats
  // ============================================================================
  public captureLocationMetricSnapshot(gloc: GoogleLocation): LocationMetricSnapshot | null {
    if (!this.policy.allowHistoricalMetrics) return null;

    const now = new Date();
    const snapshotDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);

    const locRevs = this.reviews.filter((r) => r.googleLocationId === gloc.id);
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let ratingOnlyCount = 0;
    let sumStars = 0;
    let ratedCount = 0;

    for (const r of locRevs) {
      if (r.isRatingOnly) ratingOnlyCount++;
      if (r.starRating && r.starRating >= 1 && r.starRating <= 5) {
        counts[r.starRating as 1 | 2 | 3 | 4 | 5]++;
        sumStars += r.starRating;
        ratedCount++;
      }
    }

    const avg = ratedCount > 0 ? Number((sumStars / ratedCount).toFixed(2)) : gloc.averageRating;
    const existing = this.metricSnapshots.find(
      (s) => s.googleLocationId === gloc.id && s.snapshotDate === snapshotDate
    );
    const capturedAt = now.toISOString();

    if (existing) {
      existing.averageRating = avg;
      existing.totalReviewCount = Math.max(gloc.totalReviewCount, locRevs.length);
      existing.star1Count = counts[1];
      existing.star2Count = counts[2];
      existing.star3Count = counts[3];
      existing.star4Count = counts[4];
      existing.star5Count = counts[5];
      existing.ratingOnlyCount = ratingOnlyCount;
      existing.capturedAt = capturedAt;
      return existing;
    }

    const snap: LocationMetricSnapshot = {
      id: `snap-${crypto.randomUUID().slice(0, 10)}`,
      googleLocationId: gloc.id,
      hotelId: gloc.hotelId,
      snapshotDate,
      averageRating: avg,
      totalReviewCount: Math.max(gloc.totalReviewCount, locRevs.length),
      star1Count: counts[1],
      star2Count: counts[2],
      star3Count: counts[3],
      star4Count: counts[4],
      star5Count: counts[5],
      ratingOnlyCount,
      capturedAt,
    };
    this.metricSnapshots.unshift(snap);
    if (this.metricSnapshots.length > 500) this.metricSnapshots.length = 500;
    return snap;
  }

  public getMetricsSummaryF06(filters?: { hotelId?: string; fromDate?: string; toDate?: string }) {
    if (!this.policy.allowHistoricalMetrics) {
      throw new Error(
        'Chức năng Thống kê & Tổng hợp lịch sử (F06) đang bị KHÓA theo Chính sách Google (allowHistoricalMetrics = false). Chỉ mở sau khi có xác nhận bằng văn bản từ Google.'
      );
    }

    const targetReviews = this.reviews.filter((r) => {
      if (filters?.hotelId && r.hotelId !== filters.hotelId) return false;
      const d = r.googleCreateTime.slice(0, 10);
      if (filters?.fromDate && d < filters.fromDate) return false;
      if (filters?.toDate && d > filters.toDate) return false;
      return true;
    });

    const starDistribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let ratedCount = 0;
    let starSum = 0;
    let ratingOnlyCount = 0;

    for (const r of targetReviews) {
      if (r.isRatingOnly) ratingOnlyCount++;
      if (r.starRating && r.starRating >= 1 && r.starRating <= 5) {
        starDistribution[r.starRating]++;
        starSum += r.starRating;
        ratedCount++;
      }
    }

    const byHotelMap = new Map<
      string,
      { hotelId: string; hotelCode: string; hotelName: string; region: string; reviewCount: number; starSum: number; ratedCount: number; lowStarCount: number }
    >();
    for (const r of targetReviews) {
      if (!r.hotelId) continue;
      const h = this.hotels.find((x) => x.id === r.hotelId);
      if (!h) continue;
      const cur = byHotelMap.get(h.id) ?? {
        hotelId: h.id,
        hotelCode: h.hotelCode,
        hotelName: h.name,
        region: h.region,
        reviewCount: 0,
        starSum: 0,
        ratedCount: 0,
        lowStarCount: 0,
      };
      cur.reviewCount++;
      if (r.starRating !== null) {
        cur.starSum += r.starRating;
        cur.ratedCount++;
        if (r.starRating <= 2) cur.lowStarCount++;
      }
      byHotelMap.set(h.id, cur);
    }

    const byHotel = Array.from(byHotelMap.values())
      .map((x) => ({
        hotelId: x.hotelId,
        hotelCode: x.hotelCode,
        hotelName: x.hotelName,
        region: x.region,
        reviewCount: x.reviewCount,
        averageRating: x.ratedCount > 0 ? Number((x.starSum / x.ratedCount).toFixed(2)) : null,
        lowStarCount: x.lowStarCount,
      }))
      .sort((a, b) => b.reviewCount - a.reviewCount);

    // Topic counts only when allowAiProcessing is also enabled
    const topicBreakdown = this.policy.allowAiProcessing
      ? this.topicCatalog
          .map((cat) => {
            const matches = this.reviewTopics.filter(
              (rt) =>
                rt.isActive &&
                rt.topicId === cat.id &&
                targetReviews.some((tr) => tr.id === rt.reviewId)
            );
            return {
              topicCode: cat.code,
              topicNameVi: cat.nameVi,
              count: matches.length,
              negativeCount: matches.filter((m) => m.topicSentiment === 'NEGATIVE').length,
            };
          })
          .filter((t) => t.count > 0)
          .sort((a, b) => b.count - a.count)
      : [];

    const snapshots = this.metricSnapshots
      .filter((s) => {
        if (filters?.hotelId && s.hotelId !== filters.hotelId) return false;
        if (filters?.fromDate && s.snapshotDate < filters.fromDate) return false;
        if (filters?.toDate && s.snapshotDate > filters.toDate) return false;
        return true;
      })
      .slice(0, 100);

    return {
      formulaNote:
        'Toàn bộ số lượng, tỷ lệ và điểm trung bình được tính toán chính xác bằng chương trình thống kê (không dùng AI tính toán) theo BA Mục 3.3.',
      totalReviews: targetReviews.length,
      averageRating: ratedCount > 0 ? Number((starSum / ratedCount).toFixed(2)) : null,
      ratingOnlyCount,
      ratingOnlyRatioPct:
        targetReviews.length > 0 ? Number(((ratingOnlyCount / targetReviews.length) * 100).toFixed(1)) : 0,
      starDistribution,
      byHotel,
      topicBreakdown,
      snapshots,
    };
  }

  // ============================================================================
  // BA Mục 7 (PA3) & Phụ lục 1A/1C — Branch Mapping CSV + PA3 Hub Export CSV
  // ============================================================================
  private csvCell(v: unknown): string {
    const s = v === null || v === undefined ? '' : String(v);
    if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  private parseCsvLine(line: string): string[] {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  public exportBranchMappingCsv(): string {
    const header = [
      'hotelCode',
      'name',
      'region',
      'address',
      'latitude',
      'longitude',
      'hubHotelId',
      'googleConnectionId',
      'googleAccountId',
      'googleAccountRole',
      'googleLocationId',
      'connectionStatus',
    ];
    const rows = this.hotels.map((h) => {
      const gloc = this.googleLocations.find((l) => l.hotelId === h.id);
      return [
        h.hotelCode,
        h.name,
        h.region,
        h.address,
        h.latitude ?? '',
        h.longitude ?? '',
        h.hubHotelId ?? '',
        gloc?.googleConnectionId ?? '',
        gloc?.googleAccountId ?? '',
        gloc?.googleAccountRole ?? 'OWNER',
        gloc?.googleLocationId ?? '',
        gloc?.connectionStatus ?? 'UNVERIFIED',
      ]
        .map((c) => this.csvCell(c))
        .join(',');
    });
    return `\uFEFF${header.join(',')}\n${rows.join('\n')}`;
  }

  public importBranchMappingCsv(
    csvText: string,
    actor: User
  ): { created: number; updated: number; skipped: number; totalRows: number } {
    const clean = csvText.replace(/^\uFEFF/, '').trim();
    const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      throw new Error('File CSV Mapping cần có dòng tiêu đề và ít nhất 1 dòng dữ liệu chi nhánh.');
    }

    const headers = this.parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
    const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

    const codeIdx = idx(['hotelcode', 'hotel_code', 'code', 'ma_chi_nhanh']);
    if (codeIdx < 0) {
      throw new Error('CSV Mapping thiếu cột bắt buộc "hotelCode" (Mã chi nhánh A25).');
    }
    const nameIdx = idx(['name', 'hotel_name', 'ten_chi_nhanh']);
    const regionIdx = idx(['region', 'khu_vuc']);
    const addrIdx = idx(['address', 'dia_chi']);
    const latIdx = idx(['latitude', 'lat']);
    const lngIdx = idx(['longitude', 'lng']);
    const hubIdx = idx(['hubhotelid', 'hub_hotel_id', 'hub_branch_id']);
    const connIdx = idx(['googleconnectionid', 'google_connection_id']);
    const accIdx = idx(['googleaccountid', 'google_account_id']);
    const roleIdx = idx(['googleaccountrole', 'google_account_role', 'role']);
    const locIdx = idx(['googlelocationid', 'google_location_id']);

    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (let i = 1; i < lines.length; i++) {
      const cols = this.parseCsvLine(lines[i]);
      const hotelCode = (cols[codeIdx] ?? '').trim().toUpperCase();
      if (!hotelCode || hotelCode === 'OTHER') {
        skipped++;
        continue;
      }

      const roleRaw = (roleIdx >= 0 ? cols[roleIdx] : '').toUpperCase();
      const googleAccountRole: GoogleAccountRole | undefined = ['PRIMARY_OWNER', 'OWNER', 'MANAGER', 'UNKNOWN'].includes(
        roleRaw
      )
        ? (roleRaw as GoogleAccountRole)
        : undefined;

      const existing = this.hotels.find((h) => h.hotelCode.toLowerCase() === hotelCode.toLowerCase());
      if (existing) {
        this.updateHotel(existing.id, {
          name: nameIdx >= 0 && cols[nameIdx] ? cols[nameIdx] : undefined,
          region: regionIdx >= 0 && cols[regionIdx] ? cols[regionIdx] : undefined,
          address: addrIdx >= 0 && cols[addrIdx] ? cols[addrIdx] : undefined,
          latitude: latIdx >= 0 && cols[latIdx] !== '' ? Number(cols[latIdx]) : undefined,
          longitude: lngIdx >= 0 && cols[lngIdx] !== '' ? Number(cols[lngIdx]) : undefined,
          hubHotelId: hubIdx >= 0 ? cols[hubIdx] || null : undefined,
          googleConnectionId: connIdx >= 0 && cols[connIdx] ? cols[connIdx] : undefined,
          googleAccountId: accIdx >= 0 && cols[accIdx] ? cols[accIdx] : undefined,
          googleAccountRole,
          googleLocationId: locIdx >= 0 && cols[locIdx] ? cols[locIdx] : undefined,
          actor,
        });
        updated++;
      } else {
        const name = (nameIdx >= 0 && cols[nameIdx]) || `A25 Hotel - ${hotelCode}`;
        const address = (addrIdx >= 0 && cols[addrIdx]) || 'Đang cập nhật địa chỉ';
        this.createHotel({
          hotelCode,
          name,
          region: (regionIdx >= 0 && cols[regionIdx]) || 'Hà Nội',
          address,
          latitude: latIdx >= 0 && cols[latIdx] !== '' ? Number(cols[latIdx]) : null,
          longitude: lngIdx >= 0 && cols[lngIdx] !== '' ? Number(cols[lngIdx]) : null,
          hubHotelId: hubIdx >= 0 && cols[hubIdx] ? cols[hubIdx] : hotelCode,
          googleConnectionId: connIdx >= 0 && cols[connIdx] ? cols[connIdx] : null,
          googleAccountId: accIdx >= 0 && cols[accIdx] ? cols[accIdx] : null,
          googleAccountRole,
          googleLocationId: locIdx >= 0 && cols[locIdx] ? cols[locIdx] : null,
          actor,
        });
        created++;
      }
    }

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'BRANCH_MAPPING_CSV_IMPORTED',
      entityType: 'HOTEL',
      entityId: 'mapping_csv',
      beforeData: null,
      afterData: { created, updated, skipped, totalRows: lines.length - 1 },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    this.persistChanges();
    return { created, updated, skipped, totalRows: lines.length - 1 };
  }

  public exportPa3HubCsv(actor: User): { csv: string; rowCount: number } {
    if (this.reviews.length === 0) {
      throw new Error('Chưa có dữ liệu đánh giá nào để xuất file chuyển tiếp PA3 cho A25 Hub.');
    }

    const allowAi = this.policy.allowAiProcessing;
    const header = [
      'externalReviewId',
      'hotelCode',
      'hubBranchId',
      'googleLocationId',
      'googleReviewId',
      'reviewerDisplayName',
      'starRating',
      'rawComment',
      'googleCreateTime',
      'googleUpdateTime',
      'googleReplyComment',
      ...(allowAi ? ['aiSentiment', 'aiSeverity', 'aiSummaryVi'] : []),
    ];

    const rows = this.reviews.map((r) => {
      const h = this.hotels.find((x) => x.id === r.hotelId);
      const gloc = this.googleLocations.find((l) => l.id === r.googleLocationId);
      const ai = allowAi ? this.reviewAnalyses.find((a) => a.reviewId === r.id && a.isLatest) : undefined;
      return [
        `${gloc?.googleLocationId ?? r.googleLocationId}::${r.googleReviewId}`,
        h?.hotelCode ?? '',
        h?.hubHotelId ?? '',
        gloc?.googleLocationId ?? r.googleLocationId,
        r.googleReviewId,
        r.reviewerDisplayName,
        r.starRating ?? '',
        r.rawComment ?? '',
        r.googleCreateTime,
        r.googleUpdateTime,
        r.googleReplyComment ?? '',
        ...(allowAi ? [ai?.aiSentiment ?? '', ai?.aiSeverity ?? '', ai?.aiSummaryVi ?? ''] : []),
      ]
        .map((c) => this.csvCell(c))
        .join(',');
    });

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'HUB_PA3_CSV_EXPORTED',
      entityType: 'A25_HUB_INTEGRATION',
      entityId: 'pa3_export',
      beforeData: null,
      afterData: {
        rowCount: rows.length,
        allowAiIncluded: allowAi,
        allowLongTermStorage: this.policy.allowLongTermStorage,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    this.persistChanges();

    return { csv: `\uFEFF${header.join(',')}\n${rows.join('\n')}`, rowCount: rows.length };
  }

  // ============================================================================
  // BA Mục 6.1 [4] — Google Cloud Pub/Sub Real-Time Notifications Webhook
  // ============================================================================
  public getPubSubPublicConfig(): PubSubConfig {
    return {
      enabled: this.pubsubState.enabled,
      topicName: this.pubsubState.topicName,
      hasVerificationToken: Boolean(this.pubsubState.verificationToken),
      autoPushHubOnEvent: this.pubsubState.autoPushHubOnEvent,
      lastEventAt: this.pubsubState.lastEventAt,
      totalEventsReceived: this.pubsubState.totalEventsReceived,
    };
  }

  public updatePubSubConfig(
    patch: {
      enabled?: boolean;
      topicName?: string;
      verificationToken?: string;
      autoPushHubOnEvent?: boolean;
    },
    actor: User
  ): PubSubConfig {
    if (typeof patch.enabled === 'boolean') this.pubsubState.enabled = patch.enabled;
    if (patch.topicName !== undefined) this.pubsubState.topicName = patch.topicName.trim();
    if (patch.verificationToken !== undefined && patch.verificationToken.trim() !== '') {
      this.pubsubState.verificationToken = patch.verificationToken.trim();
    }
    if (typeof patch.autoPushHubOnEvent === 'boolean') {
      this.pubsubState.autoPushHubOnEvent = patch.autoPushHubOnEvent;
    }

    this.appendAuditLog({
      actorUserId: actor.id,
      actorRoleSnapshot: actor.roles.join(','),
      action: 'GOOGLE_PUBSUB_CONFIG_UPDATED',
      entityType: 'GOOGLE_PUBSUB',
      entityId: 'pubsub',
      beforeData: null,
      afterData: {
        enabled: this.pubsubState.enabled,
        topicName: this.pubsubState.topicName,
        hasVerificationToken: Boolean(this.pubsubState.verificationToken),
        autoPushHubOnEvent: this.pubsubState.autoPushHubOnEvent,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    this.persistChanges();
    return this.getPubSubPublicConfig();
  }

  public exportPubSubState() {
    return { ...this.pubsubState };
  }

  public importPubSubState(state: Partial<typeof this.pubsubState> | null) {
    if (!state) return;
    if (typeof state.enabled === 'boolean') this.pubsubState.enabled = state.enabled;
    if (typeof state.topicName === 'string') this.pubsubState.topicName = state.topicName;
    if (typeof state.verificationToken === 'string') this.pubsubState.verificationToken = state.verificationToken;
    if (typeof state.autoPushHubOnEvent === 'boolean') this.pubsubState.autoPushHubOnEvent = state.autoPushHubOnEvent;
    if (typeof state.lastEventAt === 'string' || state.lastEventAt === null) {
      this.pubsubState.lastEventAt = state.lastEventAt ?? null;
    }
    if (typeof state.totalEventsReceived === 'number') {
      this.pubsubState.totalEventsReceived = state.totalEventsReceived;
    }
  }

  public async handlePubSubNotification(params: {
    providedToken: string;
    body: {
      message?: { data?: string; messageId?: string };
      notificationType?: string;
      locationName?: string;
    };
  }): Promise<{
    accepted: boolean;
    notificationType: string;
    locationResourceName: string;
    syncJob: SyncJob;
    hubDeliveryId: string | null;
  }> {
    if (!this.pubsubState.enabled) {
      throw new Error('Google Cloud Pub/Sub Webhook đang ở trạng thái TẮT.');
    }
    if (this.pubsubState.verificationToken && params.providedToken !== this.pubsubState.verificationToken) {
      throw new Error('Pub/Sub verification token không hợp lệ.');
    }

    let decoded: { type?: string; notificationType?: string; locationName?: string; reviewName?: string } = {};
    if (params.body?.message?.data) {
      const rawStr = Buffer.from(params.body.message.data, 'base64').toString('utf8');
      decoded = JSON.parse(rawStr);
    } else {
      decoded = {
        notificationType: params.body?.notificationType,
        locationName: params.body?.locationName,
      };
    }

    const notificationType = decoded.type || decoded.notificationType || 'NEW_REVIEW';
    const locationName =
      decoded.locationName ||
      (decoded.reviewName ? decoded.reviewName.split('/reviews/')[0] : '');

    const gloc = this.googleLocations.find(
      (l) => l.locationResourceName === locationName || l.googleLocationId === locationName
    );
    if (!gloc) {
      throw new Error(`Không tìm thấy Google Location khớp với thông báo Pub/Sub: "${locationName}"`);
    }

    this.pubsubState.lastEventAt = new Date().toISOString();
    this.pubsubState.totalEventsReceived += 1;

    const syncJob = await this.syncLocationReviews(gloc.id, 'PUBSUB', null, { incremental: true });

    let hubDeliveryId: string | null = null;
    if (
      this.pubsubState.autoPushHubOnEvent &&
      this.hubSync.getPublicConfig().webhookUrl &&
      (syncJob.insertedCount > 0 || syncJob.updatedCount > 0)
    ) {
      const locReviews = this.reviews.filter((r) => r.googleLocationId === gloc.id);
      if (locReviews.length > 0) {
        const dlv = await this.hubSync.pushReviews(this, locReviews, null, 'REVIEWS_BATCH_SYNC');
        hubDeliveryId = dlv.id;
      }
    }

    this.appendAuditLog({
      actorUserId: null,
      actorRoleSnapshot: 'GOOGLE_PUBSUB',
      action: 'GOOGLE_PUBSUB_EVENT_PROCESSED',
      entityType: 'GOOGLE_LOCATION',
      entityId: gloc.id,
      beforeData: null,
      afterData: {
        notificationType,
        syncJobId: syncJob.id,
        insertedCount: syncJob.insertedCount,
        updatedCount: syncJob.updatedCount,
        hubDeliveryId,
      },
      status: syncJob.status === 'FAILED' ? 'FAILURE' : 'SUCCESS',
      errorDetail: syncJob.errorLog,
      ipAddress: '127.0.0.1',
    });
    this.persistChanges();

    return {
      accepted: true,
      notificationType,
      locationResourceName: gloc.locationResourceName,
      syncJob,
      hubDeliveryId,
    };
  }
}
