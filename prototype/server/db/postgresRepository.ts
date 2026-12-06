import crypto from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type {
  AuditLog,
  GoogleAccountRole,
  GoogleConnection,
  GoogleLocation,
  GooglePolicyConfig,
  Hotel,
  HubDeliveryLog,
  LocationMetricSnapshot,
  OperationalAlert,
  RawReviewPayload,
  Review,
  ReviewAnalysis,
  ReviewRevisionHistory,
  ReviewTopic,
  SchedulerConfig,
  SyncJob,
  TopicCatalogItem,
  User,
} from '../types.js';
import type { PrototypeStore } from '../services/store.js';

export interface DatabaseStatusInfo {
  engine: 'POSTGRESQL' | 'IN_MEMORY_FALLBACK';
  connected: boolean;
  databaseName: string | null;
  hostPreview: string | null;
  lastPersistedAt: string | null;
  lastError: string | null;
  tableCounts?: Record<string, number>;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  employee_code VARCHAR(50) UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(255) NOT NULL,
  department VARCHAR(100) NOT NULL DEFAULT 'PCNTT',
  auth_provider VARCHAR(30) NOT NULL DEFAULT 'LOCAL',
  password_hash TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_code VARCHAR(40) NOT NULL,
  PRIMARY KEY (user_id, role_code)
);

CREATE TABLE IF NOT EXISTS hotels (
  id TEXT PRIMARY KEY,
  hotel_code VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  region VARCHAR(100) NOT NULL,
  address TEXT NOT NULL,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  hub_hotel_id VARCHAR(100),
  status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE hotels ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE hotels ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
CREATE INDEX IF NOT EXISTS idx_hotels_region ON hotels (region);
CREATE INDEX IF NOT EXISTS idx_hotels_hub_id ON hotels (hub_hotel_id);

CREATE TABLE IF NOT EXISTS google_connections (
  id TEXT PRIMARY KEY,
  label VARCHAR(255) NOT NULL,
  google_account_email VARCHAR(255) NOT NULL,
  google_account_id VARCHAR(100),
  oauth_secret_ref TEXT NOT NULL,
  scopes TEXT NOT NULL,
  status VARCHAR(30) NOT NULL,
  last_token_refresh_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS google_account_id VARCHAR(100);
ALTER TABLE google_connections ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS google_locations (
  id TEXT PRIMARY KEY,
  hotel_id TEXT REFERENCES hotels(id) ON DELETE SET NULL,
  google_connection_id TEXT NOT NULL REFERENCES google_connections(id) ON DELETE RESTRICT,
  google_account_id VARCHAR(100) NOT NULL,
  google_account_role VARCHAR(30) NOT NULL DEFAULT 'OWNER',
  google_location_id VARCHAR(120) NOT NULL,
  location_resource_name VARCHAR(255) NOT NULL UNIQUE,
  google_title VARCHAR(255) NOT NULL,
  google_store_code VARCHAR(100),
  google_place_id VARCHAR(255),
  maps_uri TEXT,
  connection_status VARCHAR(30) NOT NULL DEFAULT 'CONNECTED',
  total_review_count INTEGER NOT NULL DEFAULT 0,
  average_rating NUMERIC(3,2),
  last_synced_at TIMESTAMPTZ,
  last_sync_watermark TIMESTAMPTZ
);
ALTER TABLE google_locations ADD COLUMN IF NOT EXISTS google_account_role VARCHAR(30) NOT NULL DEFAULT 'OWNER';
CREATE INDEX IF NOT EXISTS idx_google_locations_hotel ON google_locations (hotel_id);
CREATE INDEX IF NOT EXISTS idx_google_locations_conn ON google_locations (google_connection_id);

CREATE TABLE IF NOT EXISTS topic_catalog (
  id TEXT PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name_vi VARCHAR(150) NOT NULL,
  display_order SMALLINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE topic_catalog DROP COLUMN IF EXISTS default_department;

CREATE TABLE IF NOT EXISTS sync_jobs (
  id TEXT PRIMARY KEY,
  google_location_id TEXT NOT NULL REFERENCES google_locations(id) ON DELETE CASCADE,
  api_method VARCHAR(30) NOT NULL DEFAULT 'LIST_REVIEWS',
  trigger_type VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL,
  pages_fetched INTEGER NOT NULL DEFAULT 0,
  fetched_count INTEGER NOT NULL DEFAULT 0,
  inserted_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  error_log TEXT,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);
ALTER TABLE sync_jobs ADD COLUMN IF NOT EXISTS api_method VARCHAR(30) NOT NULL DEFAULT 'LIST_REVIEWS';

-- BA Mục 5.2 & Phụ lục 4.3: Lớp 1 — Payload JSON nguyên bản từ Google API (chỉ ghi khi Policy cho phép)
CREATE TABLE IF NOT EXISTS raw_review_payloads (
  id TEXT PRIMARY KEY,
  sync_job_id TEXT REFERENCES sync_jobs(id) ON DELETE SET NULL,
  google_location_id TEXT NOT NULL REFERENCES google_locations(id) ON DELETE CASCADE,
  location_resource_name VARCHAR(255) NOT NULL,
  api_method VARCHAR(30) NOT NULL DEFAULT 'LIST_REVIEWS',
  page_number INTEGER NOT NULL DEFAULT 1,
  page_token TEXT,
  next_page_token TEXT,
  http_status INTEGER NOT NULL DEFAULT 200,
  review_count INTEGER NOT NULL DEFAULT 0,
  raw_payload JSONB NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_raw_payloads_loc_fetched ON raw_review_payloads (google_location_id, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_raw_payloads_expires ON raw_review_payloads (expires_at) WHERE expires_at IS NOT NULL;

-- BA Mục 5.2 & Phụ lục 4.3: Lớp 2 — Dữ liệu Review chuẩn hóa (chống trùng theo Location ID + Review ID)
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  google_location_id TEXT NOT NULL REFERENCES google_locations(id) ON DELETE RESTRICT,
  hotel_id TEXT REFERENCES hotels(id) ON DELETE SET NULL,
  google_review_id VARCHAR(255) NOT NULL,
  google_review_name VARCHAR(500) NOT NULL UNIQUE,
  reviewer_display_name VARCHAR(255) NOT NULL,
  reviewer_profile_photo_url TEXT,
  reviewer_is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
  star_rating SMALLINT CHECK (star_rating IS NULL OR (star_rating BETWEEN 1 AND 5)),
  raw_comment TEXT,
  normalized_comment TEXT,
  detected_language VARCHAR(20),
  is_rating_only BOOLEAN NOT NULL DEFAULT FALSE,
  google_create_time TIMESTAMPTZ NOT NULL,
  google_update_time TIMESTAMPTZ NOT NULL,
  content_hash CHAR(64) NOT NULL,
  google_reply_comment TEXT,
  google_reply_update_time TIMESTAMPTZ,
  google_review_state VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
  google_reply_state VARCHAR(30) NOT NULL DEFAULT 'NO_REPLY',
  last_synced_at TIMESTAMPTZ NOT NULL,
  google_cache_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_reviews_location_gid UNIQUE (google_location_id, google_review_id)
);
ALTER TABLE reviews ALTER COLUMN google_cache_expires_at DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reviews_hotel_created ON reviews (hotel_id, google_create_time DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_expires ON reviews (google_cache_expires_at) WHERE google_cache_expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS review_revision_history (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  previous_star_rating SMALLINT,
  previous_comment TEXT,
  previous_google_update_time TIMESTAMPTZ NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_review_revision UNIQUE (review_id, revision_number)
);

CREATE TABLE IF NOT EXISTS review_analysis (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  analysis_version INTEGER NOT NULL DEFAULT 1,
  is_latest BOOLEAN NOT NULL DEFAULT TRUE,
  analysis_status VARCHAR(30) NOT NULL,
  ai_provider VARCHAR(50),
  ai_model VARCHAR(100),
  prompt_version VARCHAR(50),
  ai_sentiment VARCHAR(20),
  ai_severity VARCHAR(20),
  ai_priority VARCHAR(10),
  ai_summary_vi TEXT,
  ai_extracted_issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_suggested_action TEXT,
  ai_suggested_reply TEXT,
  ai_confidence_score NUMERIC(4,3),
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_review_analysis_ver UNIQUE (review_id, analysis_version)
);

CREATE TABLE IF NOT EXISTS review_topics (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  review_analysis_id TEXT REFERENCES review_analysis(id) ON DELETE SET NULL,
  topic_id TEXT NOT NULL REFERENCES topic_catalog(id) ON DELETE RESTRICT,
  topic_sentiment VARCHAR(20) NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'AI',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  evidence_snippet TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

-- BA Mục 7.1 & F07: Nhật ký đối chiếu Gửi/Nhận & Hàng đợi Retry sang A25 Hub (lưu PostgreSQL)
CREATE TABLE IF NOT EXISTS hub_delivery_logs (
  id TEXT PRIMARY KEY,
  event_type VARCHAR(40) NOT NULL,
  target_url TEXT NOT NULL,
  hotel_count INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  accepted_count INTEGER,
  failed_count INTEGER NOT NULL DEFAULT 0,
  failed_review_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  http_status INTEGER,
  status VARCHAR(20) NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  response_preview TEXT,
  error_message TEXT,
  sent_at TIMESTAMPTZ NOT NULL,
  triggered_by VARCHAR(150) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hub_deliveries_sent ON hub_delivery_logs (sent_at DESC);

-- BA Phụ lục 4.3: Nhật ký kỹ thuật bất biến (Append-only — KHÔNG chứa nội dung review hay token)
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT PRIMARY KEY,
  actor_user_id TEXT,
  actor_role_snapshot VARCHAR(150),
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(120) NOT NULL,
  before_data JSONB,
  after_data JSONB,
  status VARCHAR(20) NOT NULL,
  error_detail TEXT,
  ip_address VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json JSONB,
  encrypted_value TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- BA Mục 5.2, 6.4, Phụ lục 4.3: Snapshot chỉ số địa điểm theo kỳ (CHỈ ghi khi allowHistoricalMetrics = true)
CREATE TABLE IF NOT EXISTS location_metrics_snapshots (
  id TEXT PRIMARY KEY,
  google_location_id TEXT NOT NULL REFERENCES google_locations(id) ON DELETE CASCADE,
  hotel_id TEXT REFERENCES hotels(id) ON DELETE SET NULL,
  snapshot_date DATE NOT NULL,
  average_rating NUMERIC(3,2),
  total_review_count INTEGER NOT NULL DEFAULT 0,
  star1_count INTEGER NOT NULL DEFAULT 0,
  star2_count INTEGER NOT NULL DEFAULT 0,
  star3_count INTEGER NOT NULL DEFAULT 0,
  star4_count INTEGER NOT NULL DEFAULT 0,
  star5_count INTEGER NOT NULL DEFAULT 0,
  rating_only_count INTEGER NOT NULL DEFAULT 0,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (google_location_id, snapshot_date)
);
CREATE INDEX IF NOT EXISTS idx_metrics_snapshots_date ON location_metrics_snapshots (snapshot_date DESC);

-- BA Mục 2.1 #7 & Mục 4 Bước 7: Cảnh báo vận hành chủ động (OAuth/Quota 0 QPM/Sync/Hub)
CREATE TABLE IF NOT EXISTS operational_alerts (
  id TEXT PRIMARY KEY,
  category VARCHAR(40) NOT NULL,
  severity VARCHAR(20) NOT NULL,
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  entity_ref VARCHAR(150),
  status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
  webhook_dispatched BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by VARCHAR(150)
);
CREATE INDEX IF NOT EXISTS idx_operational_alerts_created ON operational_alerts (created_at DESC);
`;

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val) return new Date(val).toISOString();
  return new Date().toISOString();
}

function toIsoOrNull(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return val.toISOString();
  return new Date(String(val)).toISOString();
}

function deriveAesKey(): Buffer {
  const secret =
    process.env.DB_ENCRYPTION_KEY ||
    process.env.AUTH_SECRET ||
    'a25-hotels-pg-dev-encryption-key-change-in-production';
  return crypto.scryptSync(secret, 'a25-aes-gcm-salt', 32);
}

export function encryptJsonSecret(data: unknown): string {
  const key = deriveAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(data), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptJsonSecret<T>(payload: string | null | undefined): T | null {
  if (!payload) return null;
  const parts = payload.split('.');
  if (parts.length !== 3) return null;
  try {
    const key = deriveAesKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const encrypted = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}

export class PostgresRepository {
  private pool: Pool;
  private connected = false;
  private databaseName: string | null = null;
  private hostPreview: string | null = null;
  private lastPersistedAt: string | null = null;
  private lastError: string | null = null;

  private syncRunning = false;
  private syncQueued = false;
  private activePromise: Promise<void> | null = null;
  private boundStore: PrototypeStore | null = null;

  constructor(databaseUrl: string) {
    let isRemoteCloudDb = false;
    try {
      const parsed = new URL(databaseUrl);
      this.databaseName = parsed.pathname.replace(/^\//, '') || null;
      this.hostPreview = `${parsed.hostname}:${parsed.port || '5432'}`;
      const isLocalHost = ['localhost', '127.0.0.1', '::1', 'postgres'].includes(parsed.hostname.toLowerCase());
      const sslMode = parsed.searchParams.get('sslmode');
      isRemoteCloudDb = !isLocalHost || sslMode === 'require' || sslMode === 'verify-full' || process.env.PGSSL === 'true';
    } catch {
      this.hostPreview = 'postgresql';
    }
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: isRemoteCloudDb ? 15_000 : 5_000,
      ...(isRemoteCloudDb ? { ssl: { rejectUnauthorized: false } } : {}),
    });
  }

  public async connectAndInit(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query(SCHEMA_SQL);
      const dbRes = await client.query<{ db: string }>('SELECT current_database() AS db');
      this.databaseName = dbRes.rows[0]?.db ?? this.databaseName;
      this.connected = true;
      this.lastError = null;
    } catch (err) {
      this.connected = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      client.release();
    }
  }

  public async close(): Promise<void> {
    await this.flush();
    await this.pool.end();
    this.connected = false;
  }

  public async getHealthStatus(): Promise<DatabaseStatusInfo> {
    if (!this.connected) {
      return {
        engine: 'POSTGRESQL',
        connected: false,
        databaseName: this.databaseName,
        hostPreview: this.hostPreview,
        lastPersistedAt: this.lastPersistedAt,
        lastError: this.lastError,
      };
    }
    try {
      const countsRes = await this.pool.query<{ tbl: string; cnt: string }>(`
        SELECT 'hotels' AS tbl, COUNT(*)::text AS cnt FROM hotels
        UNION ALL SELECT 'google_connections', COUNT(*)::text FROM google_connections
        UNION ALL SELECT 'google_locations', COUNT(*)::text FROM google_locations
        UNION ALL SELECT 'raw_review_payloads', COUNT(*)::text FROM raw_review_payloads
        UNION ALL SELECT 'reviews', COUNT(*)::text FROM reviews
        UNION ALL SELECT 'review_analysis', COUNT(*)::text FROM review_analysis
        UNION ALL SELECT 'sync_jobs', COUNT(*)::text FROM sync_jobs
        UNION ALL SELECT 'hub_delivery_logs', COUNT(*)::text FROM hub_delivery_logs
        UNION ALL SELECT 'location_metrics_snapshots', COUNT(*)::text FROM location_metrics_snapshots
        UNION ALL SELECT 'operational_alerts', COUNT(*)::text FROM operational_alerts
        UNION ALL SELECT 'users', COUNT(*)::text FROM users
        UNION ALL SELECT 'audit_logs', COUNT(*)::text FROM audit_logs
      `);
      const tableCounts: Record<string, number> = {};
      for (const r of countsRes.rows) tableCounts[r.tbl] = Number(r.cnt);
      return {
        engine: 'POSTGRESQL',
        connected: true,
        databaseName: this.databaseName,
        hostPreview: this.hostPreview,
        lastPersistedAt: this.lastPersistedAt,
        lastError: this.lastError,
        tableCounts,
      };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return {
        engine: 'POSTGRESQL',
        connected: false,
        databaseName: this.databaseName,
        hostPreview: this.hostPreview,
        lastPersistedAt: this.lastPersistedAt,
        lastError: this.lastError,
      };
    }
  }

  public async loadIntoStore(store: PrototypeStore): Promise<boolean> {
    const userCountRes = await this.pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM users');
    if (Number(userCountRes.rows[0]?.cnt || 0) === 0) {
      return false;
    }

    const [
      usersRes,
      rolesRes,
      hotelsRes,
      connsRes,
      locsRes,
      topicsRes,
      rawPayloadsRes,
      reviewsRes,
      revisionsRes,
      analysesRes,
      revTopicsRes,
      syncJobsRes,
      hubDelivRes,
      snapshotsRes,
      alertsRes,
      auditRes,
      settingsRes,
    ] = await Promise.all([
      this.pool.query('SELECT * FROM users ORDER BY created_at ASC'),
      this.pool.query('SELECT * FROM user_roles'),
      this.pool.query('SELECT * FROM hotels ORDER BY created_at ASC, id ASC'),
      this.pool.query('SELECT * FROM google_connections ORDER BY created_at ASC'),
      this.pool.query('SELECT * FROM google_locations'),
      this.pool.query('SELECT * FROM topic_catalog ORDER BY display_order ASC'),
      this.pool.query('SELECT * FROM raw_review_payloads ORDER BY fetched_at DESC LIMIT 300'),
      this.pool.query('SELECT * FROM reviews ORDER BY google_create_time DESC'),
      this.pool.query('SELECT * FROM review_revision_history ORDER BY detected_at DESC'),
      this.pool.query('SELECT * FROM review_analysis ORDER BY created_at DESC'),
      this.pool.query('SELECT * FROM review_topics ORDER BY created_at DESC'),
      this.pool.query('SELECT * FROM sync_jobs ORDER BY started_at DESC LIMIT 200'),
      this.pool.query('SELECT * FROM hub_delivery_logs ORDER BY sent_at DESC LIMIT 200'),
      this.pool.query('SELECT * FROM location_metrics_snapshots ORDER BY snapshot_date DESC LIMIT 500'),
      this.pool.query('SELECT * FROM operational_alerts ORDER BY created_at DESC LIMIT 200'),
      this.pool.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 1000'),
      this.pool.query('SELECT * FROM app_settings'),
    ]);

    const validRoles = new Set(['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR', 'AUDITOR_VIEWER']);
    const rolesByUser = new Map<string, User['roles']>();
    for (const r of rolesRes.rows) {
      const mapped = validRoles.has(r.role_code)
        ? r.role_code
        : r.role_code === 'CSKH_MANAGER'
          ? 'CONNECTOR_OPERATOR'
          : 'AUDITOR_VIEWER';
      const list = rolesByUser.get(r.user_id) ?? [];
      if (!list.includes(mapped)) list.push(mapped);
      rolesByUser.set(r.user_id, list);
    }

    const passwordHashes: Record<string, string> = {};
    store.users = usersRes.rows.map((u) => {
      if (u.password_hash) passwordHashes[u.id] = u.password_hash;
      return {
        id: u.id,
        employeeCode: u.employee_code,
        email: u.email,
        fullName: u.full_name,
        department: u.department,
        authProvider: u.auth_provider,
        isActive: Boolean(u.is_active),
        roles: rolesByUser.get(u.id) ?? ['AUDITOR_VIEWER'],
        lastLoginAt: toIsoOrNull(u.last_login_at),
        createdAt: toIso(u.created_at),
      };
    });
    store.auth.importPasswordHashes(passwordHashes, store.users);

    store.hotels = hotelsRes.rows.map((h): Hotel => ({
      id: h.id,
      hotelCode: h.hotel_code,
      name: h.name,
      region: h.region,
      address: h.address,
      latitude: h.latitude !== null && h.latitude !== undefined ? Number(h.latitude) : null,
      longitude: h.longitude !== null && h.longitude !== undefined ? Number(h.longitude) : null,
      hubHotelId: h.hub_hotel_id ?? null,
      status: h.status,
      createdAt: toIso(h.created_at),
    }));

    store.googleConnections = connsRes.rows.map((c): GoogleConnection => ({
      id: c.id,
      label: c.label,
      googleAccountEmail: c.google_account_email,
      googleAccountId: c.google_account_id ?? null,
      oauthSecretRef: c.oauth_secret_ref,
      scopes: c.scopes,
      status: c.status,
      lastTokenRefreshAt: toIsoOrNull(c.last_token_refresh_at),
      createdAt: toIso(c.created_at),
    }));

    store.googleLocations = locsRes.rows.map((l): GoogleLocation => ({
      id: l.id,
      hotelId: l.hotel_id,
      googleConnectionId: l.google_connection_id,
      googleAccountId: l.google_account_id,
      googleAccountRole: (l.google_account_role as GoogleAccountRole) || 'OWNER',
      googleLocationId: l.google_location_id,
      locationResourceName: l.location_resource_name,
      googleTitle: l.google_title,
      googleStoreCode: l.google_store_code ?? null,
      googlePlaceId: l.google_place_id ?? null,
      mapsUri: l.maps_uri ?? null,
      connectionStatus: l.connection_status,
      totalReviewCount: Number(l.total_review_count ?? 0),
      averageRating: l.average_rating !== null && l.average_rating !== undefined ? Number(l.average_rating) : null,
      lastSyncedAt: toIsoOrNull(l.last_synced_at),
      lastSyncWatermark: toIsoOrNull(l.last_sync_watermark),
    }));

    if (topicsRes.rows.length > 0) {
      store.topicCatalog = topicsRes.rows.map((t): TopicCatalogItem => ({
        id: t.id,
        code: t.code,
        nameVi: t.name_vi,
        displayOrder: Number(t.display_order),
        isActive: Boolean(t.is_active ?? true),
      }));
    }

    store.rawPayloads = rawPayloadsRes.rows.map((rp): RawReviewPayload => ({
      id: rp.id,
      syncJobId: rp.sync_job_id ?? null,
      googleLocationId: rp.google_location_id,
      locationResourceName: rp.location_resource_name,
      apiMethod: rp.api_method ?? 'LIST_REVIEWS',
      pageNumber: Number(rp.page_number ?? 1),
      pageToken: rp.page_token ?? null,
      nextPageToken: rp.next_page_token ?? null,
      httpStatus: Number(rp.http_status ?? 200),
      reviewCount: Number(rp.review_count ?? 0),
      rawPayload: (rp.raw_payload ?? {}) as Record<string, unknown>,
      fetchedAt: toIso(rp.fetched_at),
      expiresAt: toIsoOrNull(rp.expires_at),
    }));

    store.reviews = reviewsRes.rows.map((r): Review => ({
      id: r.id,
      googleLocationId: r.google_location_id,
      hotelId: r.hotel_id,
      googleReviewId: r.google_review_id,
      googleReviewName: r.google_review_name,
      reviewerDisplayName: r.reviewer_display_name,
      reviewerProfilePhotoUrl: r.reviewer_profile_photo_url ?? null,
      reviewerIsAnonymous: Boolean(r.reviewer_is_anonymous),
      starRating: r.star_rating !== null && r.star_rating !== undefined ? Number(r.star_rating) : null,
      rawComment: r.raw_comment ?? null,
      normalizedComment: r.normalized_comment ?? null,
      detectedLanguage: r.detected_language ?? null,
      isRatingOnly: Boolean(r.is_rating_only),
      googleCreateTime: toIso(r.google_create_time),
      googleUpdateTime: toIso(r.google_update_time),
      contentHash: String(r.content_hash).trim(),
      googleReplyComment: r.google_reply_comment ?? null,
      googleReplyUpdateTime: toIsoOrNull(r.google_reply_update_time),
      googleReviewState: r.google_review_state,
      googleReplyState: r.google_reply_state === 'REPLIED_EXTERNALLY' ? 'REPLIED_EXTERNALLY' : 'NO_REPLY',
      lastSyncedAt: toIso(r.last_synced_at),
      googleCacheExpiresAt: toIsoOrNull(r.google_cache_expires_at),
      createdAt: toIso(r.created_at),
      updatedAt: toIso(r.updated_at),
    }));

    store.reviewRevisions = revisionsRes.rows.map((rv): ReviewRevisionHistory => ({
      id: rv.id,
      reviewId: rv.review_id,
      revisionNumber: Number(rv.revision_number),
      previousStarRating:
        rv.previous_star_rating !== null && rv.previous_star_rating !== undefined
          ? Number(rv.previous_star_rating)
          : null,
      previousComment: rv.previous_comment ?? null,
      previousGoogleUpdateTime: toIso(rv.previous_google_update_time),
      detectedAt: toIso(rv.detected_at),
    }));

    store.reviewAnalyses = analysesRes.rows.map((a): ReviewAnalysis => ({
      id: a.id,
      reviewId: a.review_id,
      analysisVersion: Number(a.analysis_version),
      isLatest: Boolean(a.is_latest),
      analysisStatus: a.analysis_status,
      aiProvider: a.ai_provider ?? 'A25_CONNECTOR_AI',
      aiModel: a.ai_model ?? 'a25-nlp-v1',
      promptVersion: a.prompt_version ?? 'v1.0',
      aiSentiment: a.ai_sentiment ?? null,
      aiSeverity: a.ai_severity ?? null,
      aiPriority: a.ai_priority ?? null,
      aiSummaryVi: a.ai_summary_vi ?? null,
      aiExtractedIssues: Array.isArray(a.ai_extracted_issues) ? a.ai_extracted_issues : [],
      aiSuggestedAction: a.ai_suggested_action ?? null,
      aiSuggestedReply: a.ai_suggested_reply ?? null,
      aiConfidenceScore:
        a.ai_confidence_score !== null && a.ai_confidence_score !== undefined
          ? Number(a.ai_confidence_score)
          : null,
      createdAt: toIso(a.created_at),
    }));

    store.reviewTopics = revTopicsRes.rows.map((rt): ReviewTopic => ({
      id: rt.id,
      reviewId: rt.review_id,
      reviewAnalysisId: rt.review_analysis_id ?? null,
      topicId: rt.topic_id,
      topicSentiment: rt.topic_sentiment,
      source: 'AI',
      isActive: Boolean(rt.is_active),
      evidenceSnippet: rt.evidence_snippet ?? null,
      createdAt: toIso(rt.created_at),
    }));

    store.syncJobs = syncJobsRes.rows.map((j): SyncJob => ({
      id: j.id,
      googleLocationId: j.google_location_id,
      apiMethod: j.api_method ?? 'LIST_REVIEWS',
      triggerType: j.trigger_type,
      status: j.status,
      pagesFetched: Number(j.pages_fetched),
      fetchedCount: Number(j.fetched_count),
      insertedCount: Number(j.inserted_count),
      updatedCount: Number(j.updated_count),
      errorLog: j.error_log ?? null,
      startedAt: toIso(j.started_at),
      finishedAt: toIsoOrNull(j.finished_at),
    }));

    store.hubDeliveryLogs = hubDelivRes.rows.map((d): HubDeliveryLog => ({
      id: d.id,
      eventType: d.event_type,
      targetUrl: d.target_url,
      hotelCount: Number(d.hotel_count ?? 0),
      sentCount: Number(d.sent_count ?? 0),
      acceptedCount: d.accepted_count !== null && d.accepted_count !== undefined ? Number(d.accepted_count) : null,
      failedCount: Number(d.failed_count ?? 0),
      failedReviewIds: Array.isArray(d.failed_review_ids) ? d.failed_review_ids : [],
      httpStatus: d.http_status !== null && d.http_status !== undefined ? Number(d.http_status) : null,
      status: d.status,
      retryCount: Number(d.retry_count ?? 0),
      durationMs: Number(d.duration_ms ?? 0),
      responsePreview: d.response_preview ?? null,
      errorMessage: d.error_message ?? null,
      sentAt: toIso(d.sent_at),
      triggeredBy: d.triggered_by,
    }));

    store.metricSnapshots = snapshotsRes.rows.map((s): LocationMetricSnapshot => ({
      id: s.id,
      googleLocationId: s.google_location_id,
      hotelId: s.hotel_id ?? null,
      snapshotDate:
        s.snapshot_date instanceof Date
          ? s.snapshot_date.toISOString().slice(0, 10)
          : String(s.snapshot_date).slice(0, 10),
      averageRating: s.average_rating !== null && s.average_rating !== undefined ? Number(s.average_rating) : null,
      totalReviewCount: Number(s.total_review_count ?? 0),
      star1Count: Number(s.star1_count ?? 0),
      star2Count: Number(s.star2_count ?? 0),
      star3Count: Number(s.star3_count ?? 0),
      star4Count: Number(s.star4_count ?? 0),
      star5Count: Number(s.star5_count ?? 0),
      ratingOnlyCount: Number(s.rating_only_count ?? 0),
      capturedAt: toIso(s.captured_at),
    }));

    store.operationalAlerts = alertsRes.rows.map((a): OperationalAlert => ({
      id: a.id,
      category: a.category,
      severity: a.severity,
      title: a.title,
      message: a.message,
      entityRef: a.entity_ref ?? null,
      status: a.status,
      webhookDispatched: Boolean(a.webhook_dispatched),
      createdAt: toIso(a.created_at),
      acknowledgedAt: toIsoOrNull(a.acknowledged_at),
      acknowledgedBy: a.acknowledged_by ?? null,
    }));

    const loadedAudits: AuditLog[] = auditRes.rows.map((l) => ({
      id: Number(l.id),
      actorUserId: l.actor_user_id ?? null,
      actorRoleSnapshot: l.actor_role_snapshot ?? null,
      action: l.action,
      entityType: l.entity_type,
      entityId: l.entity_id,
      beforeData: l.before_data ?? null,
      afterData: l.after_data ?? null,
      status: l.status,
      errorDetail: l.error_detail ?? null,
      ipAddress: l.ip_address ?? '127.0.0.1',
      createdAt: toIso(l.created_at),
    }));
    store.hydrateAuditLogsFromDb(loadedAudits);

    const settingsMap = new Map(settingsRes.rows.map((s) => [String(s.key), s]));

    const policyJson = settingsMap.get('google_policy_config')?.value_json as Partial<GooglePolicyConfig> | undefined;
    if (policyJson) {
      store.policy = { ...store.policy, ...policyJson };
    }

    const schedJson = settingsMap.get('scheduler_config')?.value_json as Partial<SchedulerConfig> | undefined;
    if (schedJson) {
      store.schedulerConfig = { ...store.schedulerConfig, ...schedJson };
    }

    const googleOAuthEnc = settingsMap.get('google_oauth_config')?.encrypted_value as string | undefined;
    if (googleOAuthEnc) {
      const dec = decryptJsonSecret<Parameters<typeof store.googleAuth.importPersistedState>[0]>(googleOAuthEnc);
      if (dec) store.googleAuth.importPersistedState(dec);
    }

    const hubCfgEnc = settingsMap.get('a25_hub_config')?.encrypted_value as string | undefined;
    if (hubCfgEnc) {
      const dec = decryptJsonSecret<Parameters<typeof store.hubSync.importPersistedState>[0]>(hubCfgEnc);
      if (dec) store.hubSync.importPersistedState(dec);
    }

    const alertCfgEnc = settingsMap.get('alert_config')?.encrypted_value as string | undefined;
    if (alertCfgEnc) {
      const dec = decryptJsonSecret<Parameters<typeof store.alerts.importPersistedState>[0]>(alertCfgEnc);
      if (dec) store.alerts.importPersistedState(dec);
    }

    const pubsubCfgEnc = settingsMap.get('pubsub_config')?.encrypted_value as string | undefined;
    if (pubsubCfgEnc) {
      const dec = decryptJsonSecret<Parameters<typeof store.importPubSubState>[0]>(pubsubCfgEnc);
      if (dec) store.importPubSubState(dec);
    }

    return true;
  }

  public scheduleSync(store: PrototypeStore): void {
    this.boundStore = store;
    if (this.syncRunning) {
      this.syncQueued = true;
      return;
    }
    this.activePromise = this.runSyncLoop();
  }

  public async flush(): Promise<void> {
    if (this.activePromise) {
      await this.activePromise;
    }
  }

  private async runSyncLoop(): Promise<void> {
    this.syncRunning = true;
    try {
      do {
        this.syncQueued = false;
        if (this.boundStore) {
          await this.syncFromStore(this.boundStore);
        }
      } while (this.syncQueued);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      console.error('[PostgreSQL Sync Error]', this.lastError);
    } finally {
      this.syncRunning = false;
      this.activePromise = null;
    }
  }

  public async syncFromStore(store: PrototypeStore): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.upsertCoreTables(client, store);
      await client.query('COMMIT');
      this.lastPersistedAt = new Date().toISOString();
      this.lastError = null;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * BA Phụ lục 4.4 — Transactional SQL Retention TTL Auto-Purge
   */
  public async purgeExpiredData(cutoffIso: string): Promise<{
    purgedRawPayloads: number;
    purgedReviews: number;
  }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const rpRes = await client.query(
        'DELETE FROM raw_review_payloads WHERE expires_at IS NOT NULL AND expires_at <= $1',
        [cutoffIso]
      );
      const revRes = await client.query(
        'DELETE FROM reviews WHERE google_cache_expires_at IS NOT NULL AND google_cache_expires_at <= $1',
        [cutoffIso]
      );
      await client.query('COMMIT');
      return {
        purgedRawPayloads: rpRes.rowCount ?? 0,
        purgedReviews: revRes.rowCount ?? 0,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  public async clearAllReviewsAndPayloads(store: PrototypeStore): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM review_topics');
      await client.query('DELETE FROM review_analysis');
      await client.query('DELETE FROM review_revision_history');
      await client.query('DELETE FROM raw_review_payloads');
      await client.query('DELETE FROM reviews');
      await this.upsertCoreTables(client, store);
      await client.query('COMMIT');
      this.lastPersistedAt = new Date().toISOString();
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  public async deleteHotelById(hotelId: string, store: PrototypeStore): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM location_metrics_snapshots WHERE hotel_id = $1', [hotelId]);
      await client.query('DELETE FROM reviews WHERE hotel_id = $1', [hotelId]);
      await client.query('DELETE FROM google_locations WHERE hotel_id = $1', [hotelId]);
      await client.query('DELETE FROM hotels WHERE id = $1', [hotelId]);
      await this.upsertCoreTables(client, store);
      await client.query('COMMIT');
      this.lastPersistedAt = new Date().toISOString();
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  public async deleteAllHotels(store: PrototypeStore): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM location_metrics_snapshots');
      await client.query('DELETE FROM review_topics');
      await client.query('DELETE FROM review_analysis');
      await client.query('DELETE FROM review_revision_history');
      await client.query('DELETE FROM raw_review_payloads');
      await client.query('DELETE FROM reviews');
      await client.query('DELETE FROM sync_jobs');
      await client.query('DELETE FROM google_locations');
      await client.query('DELETE FROM hotels');
      await this.upsertCoreTables(client, store);
      await client.query('COMMIT');
      this.lastPersistedAt = new Date().toISOString();
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  private async upsertCoreTables(client: PoolClient, store: PrototypeStore): Promise<void> {
    for (const t of store.topicCatalog) {
      await client.query(
        `INSERT INTO topic_catalog (id, code, name_vi, display_order, is_active)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET name_vi = EXCLUDED.name_vi, display_order = EXCLUDED.display_order`,
        [t.id, t.code, t.nameVi, t.displayOrder, t.isActive]
      );
    }

    for (const h of store.hotels) {
      await client.query(
        `INSERT INTO hotels (id, hotel_code, name, region, address, latitude, longitude, hub_hotel_id, status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
         ON CONFLICT (id) DO UPDATE SET
           hotel_code = EXCLUDED.hotel_code,
           name = EXCLUDED.name,
           region = EXCLUDED.region,
           address = EXCLUDED.address,
           latitude = EXCLUDED.latitude,
           longitude = EXCLUDED.longitude,
           hub_hotel_id = EXCLUDED.hub_hotel_id,
           status = EXCLUDED.status,
           updated_at = NOW()`,
        [
          h.id,
          h.hotelCode,
          h.name,
          h.region,
          h.address,
          h.latitude,
          h.longitude,
          h.hubHotelId,
          h.status,
          h.createdAt,
        ]
      );
    }

    const hashes = store.auth.exportPasswordHashes();
    for (const u of store.users) {
      await client.query(
        `INSERT INTO users (id, employee_code, email, full_name, department, auth_provider, password_hash, is_active, last_login_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
         ON CONFLICT (id) DO UPDATE SET
           employee_code = EXCLUDED.employee_code,
           email = EXCLUDED.email,
           full_name = EXCLUDED.full_name,
           department = EXCLUDED.department,
           password_hash = EXCLUDED.password_hash,
           is_active = EXCLUDED.is_active,
           last_login_at = EXCLUDED.last_login_at,
           updated_at = NOW()`,
        [
          u.id,
          u.employeeCode,
          u.email,
          u.fullName,
          u.department,
          u.authProvider,
          hashes[u.id] ?? null,
          u.isActive,
          u.lastLoginAt,
          u.createdAt,
        ]
      );
      await client.query('DELETE FROM user_roles WHERE user_id = $1', [u.id]);
      for (const role of u.roles) {
        await client.query(
          'INSERT INTO user_roles (user_id, role_code) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [u.id, role]
        );
      }
    }

    for (const c of store.googleConnections) {
      await client.query(
        `INSERT INTO google_connections (id, label, google_account_email, google_account_id, oauth_secret_ref, scopes, status, last_token_refresh_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           label = EXCLUDED.label,
           google_account_email = EXCLUDED.google_account_email,
           google_account_id = EXCLUDED.google_account_id,
           oauth_secret_ref = EXCLUDED.oauth_secret_ref,
           scopes = EXCLUDED.scopes,
           status = EXCLUDED.status,
           last_token_refresh_at = EXCLUDED.last_token_refresh_at`,
        [
          c.id,
          c.label,
          c.googleAccountEmail,
          c.googleAccountId,
          c.oauthSecretRef,
          c.scopes,
          c.status,
          c.lastTokenRefreshAt,
          c.createdAt,
        ]
      );
    }

    for (const l of store.googleLocations) {
      await client.query(
        `INSERT INTO google_locations (
           id, hotel_id, google_connection_id, google_account_id, google_account_role, google_location_id,
           location_resource_name, google_title, google_store_code, google_place_id,
           maps_uri, connection_status, total_review_count, average_rating, last_synced_at, last_sync_watermark
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (id) DO UPDATE SET
           hotel_id = EXCLUDED.hotel_id,
           google_connection_id = EXCLUDED.google_connection_id,
           google_account_role = EXCLUDED.google_account_role,
           google_title = EXCLUDED.google_title,
           google_store_code = EXCLUDED.google_store_code,
           google_place_id = EXCLUDED.google_place_id,
           maps_uri = EXCLUDED.maps_uri,
           connection_status = EXCLUDED.connection_status,
           total_review_count = EXCLUDED.total_review_count,
           average_rating = EXCLUDED.average_rating,
           last_synced_at = EXCLUDED.last_synced_at,
           last_sync_watermark = EXCLUDED.last_sync_watermark`,
        [
          l.id,
          l.hotelId,
          l.googleConnectionId,
          l.googleAccountId,
          l.googleAccountRole || 'OWNER',
          l.googleLocationId,
          l.locationResourceName,
          l.googleTitle,
          l.googleStoreCode,
          l.googlePlaceId,
          l.mapsUri,
          l.connectionStatus,
          l.totalReviewCount,
          l.averageRating,
          l.lastSyncedAt,
          l.lastSyncWatermark,
        ]
      );
    }

    for (const j of store.syncJobs.slice(0, 200)) {
      await client.query(
        `INSERT INTO sync_jobs (id, google_location_id, api_method, trigger_type, status, pages_fetched, fetched_count, inserted_count, updated_count, error_log, started_at, finished_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           pages_fetched = EXCLUDED.pages_fetched,
           fetched_count = EXCLUDED.fetched_count,
           inserted_count = EXCLUDED.inserted_count,
           updated_count = EXCLUDED.updated_count,
           error_log = EXCLUDED.error_log,
           finished_at = EXCLUDED.finished_at`,
        [
          j.id,
          j.googleLocationId,
          j.apiMethod,
          j.triggerType,
          j.status,
          j.pagesFetched,
          j.fetchedCount,
          j.insertedCount,
          j.updatedCount,
          j.errorLog,
          j.startedAt,
          j.finishedAt,
        ]
      );
    }

    for (const rp of store.rawPayloads.slice(0, 300)) {
      await client.query(
        `INSERT INTO raw_review_payloads (
           id, sync_job_id, google_location_id, location_resource_name, api_method,
           page_number, page_token, next_page_token, http_status, review_count, raw_payload, fetched_at, expires_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13)
         ON CONFLICT (id) DO NOTHING`,
        [
          rp.id,
          rp.syncJobId,
          rp.googleLocationId,
          rp.locationResourceName,
          rp.apiMethod,
          rp.pageNumber,
          rp.pageToken,
          rp.nextPageToken,
          rp.httpStatus,
          rp.reviewCount,
          JSON.stringify(rp.rawPayload),
          rp.fetchedAt,
          rp.expiresAt,
        ]
      );
    }

    for (const r of store.reviews) {
      await client.query(
        `INSERT INTO reviews (
           id, google_location_id, hotel_id, google_review_id, google_review_name,
           reviewer_display_name, reviewer_profile_photo_url, reviewer_is_anonymous,
           star_rating, raw_comment, normalized_comment, detected_language, is_rating_only,
           google_create_time, google_update_time, content_hash,
           google_reply_comment, google_reply_update_time,
           google_review_state, google_reply_state, last_synced_at, google_cache_expires_at, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
         ON CONFLICT (id) DO UPDATE SET
           hotel_id = EXCLUDED.hotel_id,
           star_rating = EXCLUDED.star_rating,
           raw_comment = EXCLUDED.raw_comment,
           normalized_comment = EXCLUDED.normalized_comment,
           detected_language = EXCLUDED.detected_language,
           is_rating_only = EXCLUDED.is_rating_only,
           google_update_time = EXCLUDED.google_update_time,
           content_hash = EXCLUDED.content_hash,
           google_reply_comment = EXCLUDED.google_reply_comment,
           google_reply_update_time = EXCLUDED.google_reply_update_time,
           google_review_state = EXCLUDED.google_review_state,
           google_reply_state = EXCLUDED.google_reply_state,
           last_synced_at = EXCLUDED.last_synced_at,
           google_cache_expires_at = EXCLUDED.google_cache_expires_at,
           updated_at = EXCLUDED.updated_at`,
        [
          r.id,
          r.googleLocationId,
          r.hotelId,
          r.googleReviewId,
          r.googleReviewName,
          r.reviewerDisplayName,
          r.reviewerProfilePhotoUrl,
          r.reviewerIsAnonymous,
          r.starRating,
          r.rawComment,
          r.normalizedComment,
          r.detectedLanguage,
          r.isRatingOnly,
          r.googleCreateTime,
          r.googleUpdateTime,
          r.contentHash,
          r.googleReplyComment,
          r.googleReplyUpdateTime,
          r.googleReviewState,
          r.googleReplyState,
          r.lastSyncedAt,
          r.googleCacheExpiresAt,
          r.createdAt,
          r.updatedAt,
        ]
      );
    }

    for (const rv of store.reviewRevisions) {
      await client.query(
        `INSERT INTO review_revision_history (id, review_id, revision_number, previous_star_rating, previous_comment, previous_google_update_time, detected_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO NOTHING`,
        [
          rv.id,
          rv.reviewId,
          rv.revisionNumber,
          rv.previousStarRating,
          rv.previousComment,
          rv.previousGoogleUpdateTime,
          rv.detectedAt,
        ]
      );
    }

    for (const a of store.reviewAnalyses) {
      await client.query(
        `INSERT INTO review_analysis (
           id, review_id, analysis_version, is_latest, analysis_status,
           ai_provider, ai_model, prompt_version, ai_sentiment, ai_severity, ai_priority,
           ai_summary_vi, ai_extracted_issues, ai_suggested_action, ai_suggested_reply, ai_confidence_score, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17)
         ON CONFLICT (id) DO UPDATE SET is_latest = EXCLUDED.is_latest`,
        [
          a.id,
          a.reviewId,
          a.analysisVersion,
          a.isLatest,
          a.analysisStatus,
          a.aiProvider,
          a.aiModel,
          a.promptVersion,
          a.aiSentiment,
          a.aiSeverity,
          a.aiPriority,
          a.aiSummaryVi,
          JSON.stringify(a.aiExtractedIssues ?? []),
          a.aiSuggestedAction,
          a.aiSuggestedReply,
          a.aiConfidenceScore,
          a.createdAt,
        ]
      );
    }

    for (const rt of store.reviewTopics) {
      await client.query(
        `INSERT INTO review_topics (id, review_id, review_analysis_id, topic_id, topic_sentiment, source, is_active, evidence_snippet, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET is_active = EXCLUDED.is_active`,
        [
          rt.id,
          rt.reviewId,
          rt.reviewAnalysisId,
          rt.topicId,
          rt.topicSentiment,
          rt.source,
          rt.isActive,
          rt.evidenceSnippet,
          rt.createdAt,
        ]
      );
    }

    for (const d of store.hubDeliveryLogs.slice(0, 200)) {
      await client.query(
        `INSERT INTO hub_delivery_logs (
           id, event_type, target_url, hotel_count, sent_count, accepted_count, failed_count,
           failed_review_ids, http_status, status, retry_count, duration_ms, response_preview, error_message, sent_at, triggered_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (id) DO UPDATE SET
           accepted_count = EXCLUDED.accepted_count,
           failed_count = EXCLUDED.failed_count,
           failed_review_ids = EXCLUDED.failed_review_ids,
           http_status = EXCLUDED.http_status,
           status = EXCLUDED.status,
           retry_count = EXCLUDED.retry_count,
           duration_ms = EXCLUDED.duration_ms,
           response_preview = EXCLUDED.response_preview,
           error_message = EXCLUDED.error_message,
           sent_at = EXCLUDED.sent_at`,
        [
          d.id,
          d.eventType,
          d.targetUrl,
          d.hotelCount,
          d.sentCount,
          d.acceptedCount,
          d.failedCount,
          JSON.stringify(d.failedReviewIds ?? []),
          d.httpStatus,
          d.status,
          d.retryCount,
          d.durationMs,
          d.responsePreview,
          d.errorMessage,
          d.sentAt,
          d.triggeredBy,
        ]
      );
    }

    for (const l of store.auditLogs) {
      await client.query(
        `INSERT INTO audit_logs (id, actor_user_id, actor_role_snapshot, action, entity_type, entity_id, before_data, after_data, status, error_detail, ip_address, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12)
         ON CONFLICT (id) DO NOTHING`,
        [
          l.id,
          l.actorUserId,
          l.actorRoleSnapshot,
          l.action,
          l.entityType,
          l.entityId,
          l.beforeData ? JSON.stringify(l.beforeData) : null,
          l.afterData ? JSON.stringify(l.afterData) : null,
          l.status,
          l.errorDetail,
          l.ipAddress,
          l.createdAt,
        ]
      );
    }

    await client.query(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES ('google_policy_config', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
      [JSON.stringify(store.policy)]
    );

    await client.query(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES ('scheduler_config', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
      [JSON.stringify(store.schedulerConfig)]
    );

    await client.query(
      `INSERT INTO app_settings (key, encrypted_value, updated_at)
       VALUES ('google_oauth_config', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET encrypted_value = EXCLUDED.encrypted_value, updated_at = NOW()`,
      [encryptJsonSecret(store.googleAuth.exportPersistedState())]
    );

    for (const s of store.metricSnapshots.slice(0, 500)) {
      await client.query(
        `INSERT INTO location_metrics_snapshots (
           id, google_location_id, hotel_id, snapshot_date, average_rating, total_review_count,
           star1_count, star2_count, star3_count, star4_count, star5_count, rating_only_count, captured_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (google_location_id, snapshot_date) DO UPDATE SET
           average_rating = EXCLUDED.average_rating,
           total_review_count = EXCLUDED.total_review_count,
           star1_count = EXCLUDED.star1_count,
           star2_count = EXCLUDED.star2_count,
           star3_count = EXCLUDED.star3_count,
           star4_count = EXCLUDED.star4_count,
           star5_count = EXCLUDED.star5_count,
           rating_only_count = EXCLUDED.rating_only_count,
           captured_at = EXCLUDED.captured_at`,
        [
          s.id,
          s.googleLocationId,
          s.hotelId,
          s.snapshotDate,
          s.averageRating,
          s.totalReviewCount,
          s.star1Count,
          s.star2Count,
          s.star3Count,
          s.star4Count,
          s.star5Count,
          s.ratingOnlyCount,
          s.capturedAt,
        ]
      );
    }

    for (const a of store.operationalAlerts.slice(0, 200)) {
      await client.query(
        `INSERT INTO operational_alerts (
           id, category, severity, title, message, entity_ref, status, webhook_dispatched,
           created_at, acknowledged_at, acknowledged_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           webhook_dispatched = EXCLUDED.webhook_dispatched,
           acknowledged_at = EXCLUDED.acknowledged_at,
           acknowledged_by = EXCLUDED.acknowledged_by`,
        [
          a.id,
          a.category,
          a.severity,
          a.title,
          a.message,
          a.entityRef,
          a.status,
          a.webhookDispatched,
          a.createdAt,
          a.acknowledgedAt,
          a.acknowledgedBy,
        ]
      );
    }

    await client.query(
      `INSERT INTO app_settings (key, encrypted_value, updated_at)
       VALUES ('a25_hub_config', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET encrypted_value = EXCLUDED.encrypted_value, updated_at = NOW()`,
      [encryptJsonSecret(store.hubSync.exportPersistedState())]
    );

    await client.query(
      `INSERT INTO app_settings (key, encrypted_value, updated_at)
       VALUES ('alert_config', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET encrypted_value = EXCLUDED.encrypted_value, updated_at = NOW()`,
      [encryptJsonSecret(store.alerts.exportPersistedState())]
    );

    await client.query(
      `INSERT INTO app_settings (key, encrypted_value, updated_at)
       VALUES ('pubsub_config', $1, NOW())
       ON CONFLICT (key) DO UPDATE SET encrypted_value = EXCLUDED.encrypted_value, updated_at = NOW()`,
      [encryptJsonSecret(store.exportPubSubState())]
    );
  }
}
