-- ============================================================================
-- A25 GOOGLE REVIEW MANAGEMENT TOOL - POSTGRESQL 16+ DATABASE SCHEMA
-- Aligned with Stage 3 Design (11 Mandatory Tables + 5 Enterprise Tables)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. USERS (Bảng bắt buộc #10)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_code VARCHAR(50) UNIQUE,
    email VARCHAR(255) NOT NULL UNIQUE,
    full_name VARCHAR(255) NOT NULL,
    department VARCHAR(100),
    auth_provider VARCHAR(30) NOT NULL DEFAULT 'LOCAL'
        CHECK (auth_provider IN ('LOCAL', 'A25_HUB_SSO', 'GOOGLE_WORKSPACE')),
    external_subject_id VARCHAR(255) UNIQUE,
    password_hash VARCHAR(255),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_is_active ON users (is_active);

-- ----------------------------------------------------------------------------
-- 2. HOTELS (Bảng bắt buộc #1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hotels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hotel_code VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    region VARCHAR(100),
    address TEXT,
    hub_hotel_id VARCHAR(100) UNIQUE,
    status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE', 'INACTIVE', 'MAINTENANCE')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 3. USER ROLES & HOTEL SCOPES (Bảng bổ trợ RBAC đa vai trò & cô lập cơ sở)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_roles (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_code VARCHAR(40) NOT NULL
        CHECK (role_code IN (
            'SYSTEM_ADMIN',
            'CSKH_MANAGER',
            'CSKH_STAFF',
            'HOTEL_MANAGER',
            'DEPARTMENT_PIC',
            'REPLY_APPROVER'
        )),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, role_code)
);

CREATE TABLE IF NOT EXISTS user_hotel_scopes (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
    scope_type VARCHAR(30) NOT NULL DEFAULT 'ASSIGNED'
        CHECK (scope_type IN ('ASSIGNED', 'APPROVER', 'MANAGER')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, hotel_id, scope_type)
);

-- ----------------------------------------------------------------------------
-- 4. GOOGLE CONNECTIONS (Bảng bổ trợ kết nối OAuth 2.0)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS google_connections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    label VARCHAR(150) NOT NULL,
    google_account_email VARCHAR(255) NOT NULL,
    oauth_secret_ref VARCHAR(255) NOT NULL, -- Reference to Secret Manager / KMS only
    scopes TEXT NOT NULL DEFAULT 'https://www.googleapis.com/auth/business.manage',
    status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE', 'TOKEN_EXPIRED', 'REVOKED', 'DISCONNECTED')),
    last_token_refresh_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 5. GOOGLE LOCATIONS (Bảng bắt buộc #2)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS google_locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hotel_id UUID REFERENCES hotels(id) ON DELETE SET NULL,
    google_connection_id UUID NOT NULL REFERENCES google_connections(id) ON DELETE RESTRICT,
    google_account_id VARCHAR(100) NOT NULL,
    google_location_id VARCHAR(100) NOT NULL,
    location_resource_name VARCHAR(255) NOT NULL UNIQUE,
    google_title VARCHAR(255) NOT NULL,
    google_store_code VARCHAR(100),
    google_place_id VARCHAR(255),
    maps_uri TEXT,
    connection_status VARCHAR(30) NOT NULL DEFAULT 'CONNECTED'
        CHECK (connection_status IN ('CONNECTED', 'UNVERIFIED', 'AUTH_ERROR', 'DISCONNECTED')),
    total_review_count INTEGER NOT NULL DEFAULT 0 CHECK (total_review_count >= 0),
    average_rating NUMERIC(3,2) CHECK (average_rating >= 0.00 AND average_rating <= 5.00),
    last_synced_at TIMESTAMPTZ,
    last_sync_watermark TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_google_locations_hotel ON google_locations (hotel_id);
CREATE INDEX IF NOT EXISTS idx_google_locations_synced ON google_locations (last_synced_at DESC);

-- ----------------------------------------------------------------------------
-- 6. TOPIC CATALOG (Bảng bổ trợ 12 chủ đề chuẩn A25)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS topic_catalog (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(50) NOT NULL UNIQUE,
    name_vi VARCHAR(150) NOT NULL,
    default_department VARCHAR(50) NOT NULL,
    display_order SMALLINT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- ----------------------------------------------------------------------------
-- 7. REVIEWS (Bảng bắt buộc #3 - Dữ liệu gốc Google tách biệt AI + TTL 30 ngày)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    google_location_id UUID NOT NULL REFERENCES google_locations(id) ON DELETE RESTRICT,
    hotel_id UUID REFERENCES hotels(id) ON DELETE SET NULL,
    google_review_id VARCHAR(255) NOT NULL,
    google_review_name VARCHAR(500) NOT NULL UNIQUE,
    reviewer_display_name VARCHAR(255),
    reviewer_profile_photo_url TEXT,
    reviewer_is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
    star_rating SMALLINT CHECK (star_rating BETWEEN 1 AND 5),
    raw_comment TEXT,
    normalized_comment TEXT,
    detected_language VARCHAR(20),
    is_rating_only BOOLEAN NOT NULL DEFAULT FALSE,
    google_create_time TIMESTAMPTZ NOT NULL,
    google_update_time TIMESTAMPTZ NOT NULL,
    content_hash CHAR(64) NOT NULL,
    google_reply_comment TEXT,
    google_reply_update_time TIMESTAMPTZ,
    google_review_state VARCHAR(30) NOT NULL DEFAULT 'ACTIVE'
        CHECK (google_review_state IN ('ACTIVE', 'EDITED_BY_CUSTOMER', 'MISSING_ON_GOOGLE')),
    google_reply_state VARCHAR(30) NOT NULL DEFAULT 'NO_REPLY'
        CHECK (google_reply_state IN ('NO_REPLY', 'REPLIED_VIA_TOOL', 'REPLIED_EXTERNALLY')),
    internal_status VARCHAR(30) NOT NULL DEFAULT 'NEW'
        CHECK (internal_status IN (
            'NEW', 'IN_REVIEW', 'IN_PROCESSING', 'WAITING_REPLY_APPROVAL',
            'COMPLETED', 'NO_ACTION_REQUIRED', 'REOPENED'
        )),
    assigned_cskh_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    google_cache_expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_reviews_location_google_id UNIQUE (google_location_id, google_review_id)
);

CREATE INDEX IF NOT EXISTS idx_reviews_hotel_created ON reviews (hotel_id, google_create_time DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_hotel_status_star ON reviews (hotel_id, internal_status, star_rating);
CREATE INDEX IF NOT EXISTS idx_reviews_cache_expires ON reviews (google_cache_expires_at);

-- ----------------------------------------------------------------------------
-- 8. REVIEW REVISION HISTORY (Bảng bổ trợ lịch sử khách sửa đánh giá)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS review_revision_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL,
    previous_star_rating SMALLINT CHECK (previous_star_rating BETWEEN 1 AND 5),
    previous_comment TEXT,
    previous_google_update_time TIMESTAMPTZ NOT NULL,
    detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_review_revision UNIQUE (review_id, revision_number)
);

-- ----------------------------------------------------------------------------
-- 9. REVIEW ANALYSIS (Bảng bắt buộc #4 - Kết quả AI tách biệt dữ liệu gốc)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS review_analysis (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
    analysis_version INTEGER NOT NULL DEFAULT 1,
    is_latest BOOLEAN NOT NULL DEFAULT TRUE,
    analysis_status VARCHAR(30) NOT NULL DEFAULT 'PENDING'
        CHECK (analysis_status IN ('PENDING', 'COMPLETED', 'FAILED', 'SKIPPED_RATING_ONLY')),
    ai_provider VARCHAR(50),
    ai_model VARCHAR(100),
    prompt_version VARCHAR(50),
    ai_sentiment VARCHAR(20) CHECK (ai_sentiment IN ('POSITIVE', 'NEUTRAL', 'NEGATIVE')),
    ai_severity VARCHAR(20) CHECK (ai_severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    ai_priority VARCHAR(10) CHECK (ai_priority IN ('P1', 'P2', 'P3', 'P4')),
    ai_summary_vi TEXT,
    ai_extracted_issues JSONB,
    ai_suggested_action TEXT,
    ai_suggested_reply TEXT,
    ai_confidence_score NUMERIC(4,3) CHECK (ai_confidence_score >= 0 AND ai_confidence_score <= 1),
    human_sentiment_override VARCHAR(20) CHECK (human_sentiment_override IN ('POSITIVE', 'NEUTRAL', 'NEGATIVE')),
    human_priority_override VARCHAR(10) CHECK (human_priority_override IN ('P1', 'P2', 'P3', 'P4')),
    human_feedback_rating VARCHAR(30) CHECK (human_feedback_rating IN ('ACCURATE', 'PARTIALLY_ACCURATE', 'INACCURATE')),
    reviewed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_review_analysis_version UNIQUE (review_id, analysis_version)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_review_analysis_latest
    ON review_analysis (review_id) WHERE is_latest = TRUE;

-- ----------------------------------------------------------------------------
-- 10. REVIEW TOPICS (Bảng bắt buộc #5 - Đa chủ đề AI & Hiệu đính CSKH)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS review_topics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
    review_analysis_id UUID REFERENCES review_analysis(id) ON DELETE SET NULL,
    topic_id UUID NOT NULL REFERENCES topic_catalog(id) ON DELETE RESTRICT,
    topic_sentiment VARCHAR(20) NOT NULL CHECK (topic_sentiment IN ('POSITIVE', 'NEUTRAL', 'NEGATIVE')),
    source VARCHAR(20) NOT NULL CHECK (source IN ('AI', 'HUMAN_OVERRIDE')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    evidence_snippet TEXT,
    created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_review_topics_active
    ON review_topics (review_id, topic_id, source) WHERE is_active = TRUE;

-- ----------------------------------------------------------------------------
-- 11. PROCESSING TICKETS (Bảng bắt buộc #6 - Phiếu xử lý nội bộ A25)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS processing_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_code VARCHAR(30) NOT NULL UNIQUE,
    review_id UUID NOT NULL REFERENCES reviews(id) ON DELETE RESTRICT,
    hotel_id UUID NOT NULL REFERENCES hotels(id) ON DELETE RESTRICT,
    title VARCHAR(255) NOT NULL,
    issue_summary TEXT NOT NULL,
    primary_topic_id UUID REFERENCES topic_catalog(id) ON DELETE SET NULL,
    assigned_department VARCHAR(50) NOT NULL
        CHECK (assigned_department IN (
            'RECEPTION', 'HOUSEKEEPING', 'ENGINEERING', 'RESERVATION',
            'ACCOUNTING', 'HOTEL_MANAGEMENT', 'CSKH', 'OTHER'
        )),
    assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    priority VARCHAR(10) NOT NULL CHECK (priority IN ('P1', 'P2', 'P3', 'P4')),
    status VARCHAR(30) NOT NULL DEFAULT 'OPEN'
        CHECK (status IN (
            'OPEN', 'ASSIGNED', 'IN_PROGRESS', 'PENDING_VERIFICATION',
            'RESOLVED', 'CLOSED', 'CANCELLED'
        )),
    sla_due_at TIMESTAMPTZ NOT NULL,
    is_sla_breached BOOLEAN NOT NULL DEFAULT FALSE,
    verification_finding TEXT,
    resolution_summary TEXT,
    created_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    resolved_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    closed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tickets_hotel_status ON processing_tickets (hotel_id, status);
CREATE INDEX IF NOT EXISTS idx_tickets_sla ON processing_tickets (sla_due_at) WHERE status NOT IN ('CLOSED', 'CANCELLED');

-- ----------------------------------------------------------------------------
-- 12. TICKET HISTORY (Bảng bắt buộc #7)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ticket_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES processing_tickets(id) ON DELETE CASCADE,
    action_type VARCHAR(40) NOT NULL
        CHECK (action_type IN (
            'CREATED', 'STATUS_CHANGED', 'ASSIGNED', 'REASSIGNED',
            'COMMENT_ADDED', 'SLA_UPDATED', 'RESOLVED', 'CLOSED', 'REOPENED'
        )),
    from_status VARCHAR(30),
    to_status VARCHAR(30),
    from_department VARCHAR(50),
    to_department VARCHAR(50),
    note TEXT,
    actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_history_ticket ON ticket_history (ticket_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 13. REPLY DRAFTS (Bảng bắt buộc #8 - Ràng buộc UTF-8 <= 4096 bytes)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reply_drafts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id UUID NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL DEFAULT 1,
    source VARCHAR(30) NOT NULL CHECK (source IN ('AI_GENERATED', 'CSKH_MANUAL', 'AI_EDITED_BY_CSKH')),
    content TEXT NOT NULL,
    utf8_byte_length INTEGER NOT NULL CHECK (utf8_byte_length > 0 AND utf8_byte_length <= 4096),
    language_code VARCHAR(20) NOT NULL DEFAULT 'vi',
    status VARCHAR(30) NOT NULL DEFAULT 'DRAFT'
        CHECK (status IN (
            'DRAFT', 'PENDING_APPROVAL', 'REVISION_REQUESTED', 'REJECTED',
            'APPROVED', 'PUBLISHING', 'PUBLISHED', 'PUBLISH_FAILED', 'SUPERSEDED'
        )),
    review_content_hash_snapshot CHAR(64) NOT NULL,
    created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    submitted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    submitted_at TIMESTAMPTZ,
    published_at TIMESTAMPTZ,
    publish_error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_reply_drafts_version UNIQUE (review_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_reply_drafts_status ON reply_drafts (status);

-- ----------------------------------------------------------------------------
-- 14. REPLY APPROVALS (Bảng bắt buộc #9 - Cổng phê duyệt bắt buộc trước khi đăng)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reply_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reply_draft_id UUID NOT NULL REFERENCES reply_drafts(id) ON DELETE RESTRICT,
    approver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    decision VARCHAR(30) NOT NULL CHECK (decision IN ('APPROVED', 'REVISION_REQUESTED', 'REJECTED')),
    comment TEXT,
    approved_content_snapshot TEXT NOT NULL,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reply_approvals_draft ON reply_approvals (reply_draft_id, decided_at DESC);

-- ----------------------------------------------------------------------------
-- 15. SYNC JOBS (Bảng bổ trợ giám sát tiến trình đồng bộ)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    google_location_id UUID NOT NULL REFERENCES google_locations(id) ON DELETE CASCADE,
    trigger_type VARCHAR(20) NOT NULL CHECK (trigger_type IN ('SCHEDULED', 'MANUAL', 'PUBSUB')),
    status VARCHAR(20) NOT NULL CHECK (status IN ('RUNNING', 'SUCCESS', 'PARTIAL_ERROR', 'FAILED')),
    pages_fetched INTEGER NOT NULL DEFAULT 0,
    fetched_count INTEGER NOT NULL DEFAULT 0,
    inserted_count INTEGER NOT NULL DEFAULT 0,
    updated_count INTEGER NOT NULL DEFAULT 0,
    error_log TEXT,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ
);

-- ----------------------------------------------------------------------------
-- 16. AUDIT LOGS (Bảng bắt buộc #11 - Nhật ký truy vết bất biến Append-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    actor_role_snapshot VARCHAR(120),
    action VARCHAR(80) NOT NULL,
    entity_type VARCHAR(50) NOT NULL,
    entity_id VARCHAR(100) NOT NULL,
    before_data JSONB,
    after_data JSONB,
    status VARCHAR(20) NOT NULL CHECK (status IN ('SUCCESS', 'FAILURE')),
    error_detail TEXT,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id);

-- Enforce Append-Only immutability on audit_logs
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
