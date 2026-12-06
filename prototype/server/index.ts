import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import { PrototypeStore } from './services/store.js';
import { SchedulerService } from './services/schedulerService.js';
import { DEFAULT_PROTOTYPE_PASSWORD } from './services/authService.js';
import { hasAnyRole, logUnauthorizedAccess } from './middleware/rbac.js';
import { ROLE_LABELS, RoleCode, User } from './types.js';

declare global {
  namespace Express {
    interface Request {
      currentUser: User;
    }
  }
}

export async function createApp(customStore?: PrototypeStore) {
  const store = customStore ?? new PrototypeStore();
  if (store.users.length === 0) {
    const { loadedFromDb } = await store.connectAndLoadDatabase();
    if (!loadedFromDb) {
      await store.initializeWithSeedData();
      await store.syncDatabaseNow();
    }
  }
  store.enableAutoPersist();

  const scheduler = new SchedulerService(store);
  scheduler.applySchedule();

  const app = express();
  const allowedOrigins = (process.env.CORS_ORIGINS || process.env.FRONTEND_URL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '15mb' }));

  type AuditScopeCode = 'ALL' | 'AUDITOR_AND_OPERATOR' | 'SELF_ONLY';
  const filterAuditLogsForUser = (user: User) => {
    const isAdminUser = user.roles.includes('SYSTEM_ADMIN');
    const isAuditorUser = user.roles.includes('AUDITOR_VIEWER');
    let scope: AuditScopeCode = 'SELF_ONLY';
    let scopeLabel = 'Chỉ xem nhật ký thao tác của chính bạn (Vận hành Connector)';

    if (isAdminUser) {
      scope = 'ALL';
      scopeLabel = 'Toàn bộ hệ thống (Admin + Giám sát/Kiểm toán + Vận hành Connector + Hệ thống)';
      return { scope, scopeLabel, logs: [...store.auditLogs] };
    }

    if (isAuditorUser) {
      scope = 'AUDITOR_AND_OPERATOR';
      scopeLabel = 'Giám sát/Kiểm toán & Vận hành Connector (ẩn thao tác riêng của Admin)';
      const logs = store.auditLogs.filter((l) => {
        if (l.actorUserId === user.id) return true;
        const actorUser = l.actorUserId ? store.users.find((u) => u.id === l.actorUserId) : null;
        const roleTokens = new Set<string>([
          ...(l.actorRoleSnapshot ? l.actorRoleSnapshot.split(',').map((r) => r.trim()) : []),
          ...(actorUser ? actorUser.roles : []),
        ]);
        if (roleTokens.has('SYSTEM_ADMIN')) return false;
        return roleTokens.has('AUDITOR_VIEWER') || roleTokens.has('CONNECTOR_OPERATOR');
      });
      return { scope, scopeLabel, logs };
    }

    const logs = store.auditLogs.filter((l) => l.actorUserId === user.id);
    return { scope, scopeLabel, logs };
  };

  // Bearer Token Authentication middleware on all /api/* routes (except login, demo hints, health, OAuth callback)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (
      req.path === '/auth/login' ||
      req.path === '/auth/demo-accounts' ||
      req.path === '/health' ||
      req.path === '/google-oauth/callback' ||
      req.path === '/google-pubsub/webhook'
    ) {
      return next();
    }

    const authHeader = String(req.header('authorization') || '');
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục sử dụng PCNTT Connector' });
      return;
    }

    const token = authHeader.slice(7).trim();
    const payload = store.auth.verifyToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
      return;
    }

    const user = store.users.find((u) => u.id === payload.sub && u.isActive);
    if (!user) {
      res.status(401).json({ error: 'Tài khoản không tồn tại hoặc đã bị khóa bởi Quản trị hệ thống' });
      return;
    }
    req.currentUser = user;
    next();
  });

  // --- AUTH ---
  app.get('/api/auth/demo-accounts', (_req, res) => {
    res.json({
      defaultPasswordHint: DEFAULT_PROTOTYPE_PASSWORD,
      accounts: store.users
        .filter((u) => u.isActive)
        .map((u) => ({
          email: u.email,
          fullName: u.fullName,
          roles: u.roles,
          roleLabels: u.roles.map((r) => ROLE_LABELS[r]),
        })),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');

    const user = store.users.find((u) => u.email.toLowerCase() === email);
    if (!user || !user.isActive || !store.auth.verifyUserPassword(user.id, password)) {
      store.appendAuditLog({
        actorUserId: user?.id ?? null,
        actorRoleSnapshot: user ? user.roles.join(',') : 'ANONYMOUS',
        action: 'USER_LOGIN_FAILED',
        entityType: 'USER',
        entityId: email || 'unknown',
        beforeData: null,
        afterData: null,
        status: 'FAILURE',
        errorDetail: !user ? 'Email không tồn tại' : !user.isActive ? 'Tài khoản bị khóa' : 'Sai mật khẩu',
        ipAddress: req.ip || '127.0.0.1',
      });
      res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác (hoặc tài khoản đã bị khóa).' });
      return;
    }

    user.lastLoginAt = new Date().toISOString();
    const { token, expiresAt } = store.auth.issueToken(user);
    store.appendAuditLog({
      actorUserId: user.id,
      actorRoleSnapshot: user.roles.join(','),
      action: 'USER_LOGIN_SUCCESS',
      entityType: 'USER',
      entityId: user.id,
      beforeData: null,
      afterData: { expiresAt },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: req.ip || '127.0.0.1',
    });

    res.json({ token, expiresAt, user, roleLabels: ROLE_LABELS });
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = String(req.header('authorization') || '');
    if (authHeader.startsWith('Bearer ')) {
      store.auth.revokeToken(authHeader.slice(7).trim());
    }
    store.appendAuditLog({
      actorUserId: req.currentUser.id,
      actorRoleSnapshot: req.currentUser.roles.join(','),
      action: 'USER_LOGOUT',
      entityType: 'USER',
      entityId: req.currentUser.id,
      beforeData: null,
      afterData: null,
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: req.ip || '127.0.0.1',
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    res.json({ user: req.currentUser, roleLabels: ROLE_LABELS });
  });

  app.post('/api/auth/change-password', async (req, res) => {
    const user = req.currentUser;
    const currentPassword = String(req.body.currentPassword ?? '');
    const newPassword = String(req.body.newPassword ?? '');
    if (!store.auth.verifyUserPassword(user.id, currentPassword)) {
      res.status(400).json({ error: 'Mật khẩu hiện tại không đúng' });
      return;
    }
    try {
      store.auth.setUserPassword(user.id, newPassword);
      store.appendAuditLog({
        actorUserId: user.id,
        actorRoleSnapshot: user.roles.join(','),
        action: 'USER_PASSWORD_CHANGED',
        entityType: 'USER',
        entityId: user.id,
        beforeData: null,
        afterData: null,
        status: 'SUCCESS',
        errorDetail: null,
        ipAddress: req.ip || '127.0.0.1',
      });
      await store.flushDatabase();
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- HEALTH & CONNECTOR OVERVIEW ---
  app.get('/api/health', async (_req, res) => {
    const database = await store.getDatabaseStatus();
    res.json({
      status: 'ok',
      service: 'A25_GBP_CONNECTOR',
      mode: store.googleAuth.getMode(),
      database,
      policy: store.policy,
      scheduler: store.schedulerConfig,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/overview', async (req, res) => {
    const database = await store.getDatabaseStatus();
    const mappedHotels = store.hotels.filter((h) => Boolean(h.hubHotelId)).length;
    const activeLocations = store.googleLocations.filter((l) => l.connectionStatus === 'CONNECTED').length;
    const authErrorLocations = store.googleLocations.filter((l) => l.connectionStatus === 'AUTH_ERROR').length;
    const failedDeliveries = store.hubDeliveryLogs.filter((d) => d.status !== 'SUCCESS').length;
    const openAlertsCount = store.operationalAlerts.filter((a) => a.status === 'OPEN').length;

    const locationByHotelId = new Map(
      store.googleLocations.filter((l) => Boolean(l.hotelId)).map((l) => [l.hotelId as string, l])
    );

    const regionMap = new Map<string, { region: string; total: number; mappedHub: number; mappedGoogle: number }>();
    let bothMapped = 0;
    let hubOnly = 0;
    let googleOnly = 0;
    let unmapped = 0;

    for (const h of store.hotels) {
      const hasHub = Boolean(h.hubHotelId);
      const hasGoogle = locationByHotelId.has(h.id);
      if (hasHub && hasGoogle) bothMapped++;
      else if (hasHub) hubOnly++;
      else if (hasGoogle) googleOnly++;
      else unmapped++;

      const regKey = h.region?.trim() || 'Chưa phân loại';
      const entry = regionMap.get(regKey) ?? { region: regKey, total: 0, mappedHub: 0, mappedGoogle: 0 };
      entry.total++;
      if (hasHub) entry.mappedHub++;
      if (hasGoogle) entry.mappedGoogle++;
      regionMap.set(regKey, entry);
    }

    const regionBreakdown = Array.from(regionMap.values()).sort((a, b) => b.total - a.total);
    const totalHotelsCount = store.hotels.length;
    const mappedGoogleHotels = bothMapped + googleOnly;

    const syncBreakdown = {
      success: store.syncJobs.filter((j) => j.status === 'SUCCESS').length,
      partial: store.syncJobs.filter((j) => j.status === 'PARTIAL_ERROR').length,
      failed: store.syncJobs.filter((j) => j.status === 'FAILED').length,
      totalFetched: store.syncJobs.reduce((acc, j) => acc + (j.fetchedCount || 0), 0),
      totalInserted: store.syncJobs.reduce((acc, j) => acc + (j.insertedCount || 0), 0),
      totalUpdated: store.syncJobs.reduce((acc, j) => acc + (j.updatedCount || 0), 0),
    };

    const hubBreakdown = {
      success: store.hubDeliveryLogs.filter((d) => d.status === 'SUCCESS').length,
      partial: store.hubDeliveryLogs.filter((d) => d.status === 'PARTIAL').length,
      failed: store.hubDeliveryLogs.filter((d) => d.status === 'FAILED').length,
      totalSent: store.hubDeliveryLogs.reduce((acc, d) => acc + (d.sentCount || 0), 0),
      totalAccepted: store.hubDeliveryLogs.reduce((acc, d) => acc + (d.acceptedCount || 0), 0),
    };

    const scopedAudit = filterAuditLogsForUser(req.currentUser);
    const recentAuditLogs = scopedAudit.logs.slice(0, 6).map((l) => ({
      ...l,
      actorName: l.actorUserId
        ? store.users.find((u) => u.id === l.actorUserId)?.fullName ?? l.actorUserId
        : 'Hệ thống tự động',
    }));

    res.json({
      database,
      googleConfig: store.googleAuth.getPublicConfig(),
      hubConfig: store.hubSync.getPublicConfig(),
      policy: store.policy,
      scheduler: store.schedulerConfig,
      metrics: {
        totalHotels: totalHotelsCount,
        mappedHubHotels: mappedHotels,
        totalConnections: store.googleConnections.length,
        totalLocations: store.googleLocations.length,
        activeLocations,
        authErrorLocations,
        totalRawPayloads: store.rawPayloads.length,
        totalReviews: store.reviews.length,
        totalAiAnalyses: store.reviewAnalyses.length,
        totalSyncJobs: store.syncJobs.length,
        totalHubDeliveries: store.hubDeliveryLogs.length,
        failedDeliveries,
        totalMetricSnapshots: store.metricSnapshots.length,
        openAlertsCount,
      },
      dashboard: {
        regionBreakdown,
        mappingSummary: {
          totalHotels: totalHotelsCount,
          bothMapped,
          hubOnly,
          googleOnly,
          unmapped,
          hubCoveragePct: totalHotelsCount > 0 ? Math.round((mappedHotels / totalHotelsCount) * 100) : 0,
          googleCoveragePct: totalHotelsCount > 0 ? Math.round((mappedGoogleHotels / totalHotelsCount) * 100) : 0,
        },
        syncBreakdown,
        hubBreakdown,
        auditScope: {
          scope: scopedAudit.scope,
          scopeLabel: scopedAudit.scopeLabel,
          visibleCount: scopedAudit.logs.length,
          recentLogs: recentAuditLogs,
        },
      },
      recentSyncJobs: store.syncJobs.slice(0, 8),
      recentDeliveries: store.hubDeliveryLogs.slice(0, 8),
      recentAlerts: store.operationalAlerts.slice(0, 8),
    });
  });

  // --- MULTI-ACCOUNT GOOGLE BUSINESS PROFILE OAUTH 2.0 (BA Mục 3.1, 3.2, F02) ---
  app.get('/api/google-config', (_req, res) => {
    res.json({
      config: store.googleAuth.getPublicConfig(),
      connections: store.googleConnections.map((c) => {
        const meta = store.googleAuth.getAccountTokenMeta(c.id);
        const locationCount = store.googleLocations.filter((l) => l.googleConnectionId === c.id).length;
        return {
          ...c,
          hasRefreshToken: meta?.hasRefreshToken ?? false,
          tokenExpiresAt: meta?.tokenExpiresAt ?? null,
          isOAuthTokenReady: meta?.isConnected ?? false,
          locationCount,
        };
      }),
    });
  });

  app.post('/api/google-config', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      logUnauthorizedAccess(store, user, 'UPDATE_GOOGLE_CONFIG', 'GOOGLE_CONNECTION', 'config', 'Chỉ SYSTEM_ADMIN được sửa cấu hình Google Cloud Project');
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được cấu hình Google Cloud Project' });
      return;
    }
    const before = store.googleAuth.getPublicConfig();
    const updated = store.googleAuth.updateConfig({
      clientId: req.body.clientId,
      clientSecret: req.body.clientSecret,
      redirectUri: req.body.redirectUri,
    });
    store.appendAuditLog({
      actorUserId: user.id,
      actorRoleSnapshot: user.roles.join(','),
      action: 'GOOGLE_API_CONFIG_UPDATED',
      entityType: 'GOOGLE_CONNECTION',
      entityId: 'config',
      beforeData: { mode: before.mode, hasClientSecret: before.hasClientSecret },
      afterData: { mode: updated.mode, hasClientSecret: updated.hasClientSecret, redirectUri: updated.redirectUri },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    await store.flushDatabase();
    res.json({ config: updated });
  });

  app.get('/api/google-oauth/authorize-url', (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      logUnauthorizedAccess(store, user, 'START_GOOGLE_OAUTH', 'GOOGLE_CONNECTION', 'oauth', 'Chỉ SYSTEM_ADMIN được cấp quyền OAuth 2.0');
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được thêm tài khoản Google OAuth 2.0' });
      return;
    }
    try {
      const label = req.query.label ? String(req.query.label) : undefined;
      const { url } = store.googleAuth.buildAuthorizeUrl(user.id, label);
      res.json({ url });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/google-oauth/callback', async (req, res) => {
    const frontendUrl = store.googleAuth.getFrontendUrl();
    if (req.query.error) {
      res.redirect(`${frontendUrl}/?googleOAuthError=${encodeURIComponent(String(req.query.error))}`);
      return;
    }
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    if (!code || !state) {
      res.redirect(`${frontendUrl}/?googleOAuthError=${encodeURIComponent('Thiếu mã xác thực code/state từ Google')}`);
      return;
    }
    try {
      const { connectionId, email, label, actorUserId } = await store.googleAuth.handleOAuthCallback({
        code,
        state,
      });
      store.upsertGoogleConnection({ connectionId, email, label });
      const actor = store.users.find((u) => u.id === actorUserId) ?? null;
      store.appendAuditLog({
        actorUserId: actor?.id ?? null,
        actorRoleSnapshot: actor ? actor.roles.join(',') : 'SYSTEM_ADMIN',
        action: 'GOOGLE_OAUTH_ACCOUNT_CONNECTED',
        entityType: 'GOOGLE_CONNECTION',
        entityId: connectionId,
        beforeData: null,
        afterData: { connectedEmail: email, mode: 'REAL' },
        status: 'SUCCESS',
        errorDetail: null,
        ipAddress: '127.0.0.1',
      });
      await store.flushDatabase();
      res.redirect(`${frontendUrl}/?googleConnected=${encodeURIComponent(email)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.appendAuditLog({
        actorUserId: null,
        actorRoleSnapshot: 'SYSTEM_ADMIN',
        action: 'GOOGLE_OAUTH_CONNECT_FAILED',
        entityType: 'GOOGLE_CONNECTION',
        entityId: 'oauth',
        beforeData: null,
        afterData: null,
        status: 'FAILURE',
        errorDetail: msg,
        ipAddress: '127.0.0.1',
      });
      res.redirect(`${frontendUrl}/?googleOAuthError=${encodeURIComponent(msg)}`);
    }
  });

  app.post('/api/google-connections/:connId/discover', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được quét địa điểm từ Google' });
      return;
    }
    try {
      const result = await store.discoverLocationsForConnection(req.params.connId, user);
      await store.flushDatabase();
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/google-connections/:connId/disconnect', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được thu hồi / ngắt kết nối tài khoản Google' });
      return;
    }
    const conn = store.googleConnections.find((c) => c.id === req.params.connId);
    if (!conn) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản kết nối Google này' });
      return;
    }
    conn.status = 'DISCONNECTED';
    const config = store.googleAuth.disconnectConnection(conn.id);
    store.appendAuditLog({
      actorUserId: user.id,
      actorRoleSnapshot: user.roles.join(','),
      action: 'GOOGLE_OAUTH_ACCOUNT_DISCONNECTED',
      entityType: 'GOOGLE_CONNECTION',
      entityId: conn.id,
      beforeData: null,
      afterData: { mode: config.mode, connectedAccountCount: config.connectedAccountCount },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    await store.flushDatabase();
    res.json({ config, connection: conn });
  });

  // --- BRANCHES & 3-KEY MAPPING (BA Mục 5.1, F01, F03, F04) ---
  app.get('/api/hotels', (_req, res) => {
    const items = store.hotels.map((h) => {
      const gloc = store.googleLocations.find((l) => l.hotelId === h.id) ?? null;
      const syncedReviewCount = store.reviews.filter((r) => r.hotelId === h.id).length;
      const latestSync = gloc ? store.syncJobs.find((j) => j.googleLocationId === gloc.id) ?? null : null;
      const conn = gloc ? store.googleConnections.find((c) => c.id === gloc.googleConnectionId) ?? null : null;
      return {
        ...h,
        googleLocation: gloc,
        googleConnectionLabel: conn?.googleAccountEmail ?? null,
        syncedReviewCount,
        latestSyncJob: latestSync,
      };
    });
    res.json({ hotels: items, connections: store.googleConnections });
  });

  app.post('/api/hotels', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      logUnauthorizedAccess(store, user, 'CREATE_HOTEL', 'HOTEL', 'new', 'Không có quyền thêm chi nhánh');
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống hoặc Vận hành Connector mới được thêm chi nhánh' });
      return;
    }
    try {
      const result = store.createHotel({
        hotelCode: String(req.body.hotelCode ?? ''),
        branchName: req.body.branchName ? String(req.body.branchName) : undefined,
        name: req.body.name ? String(req.body.name) : undefined,
        brand: req.body.brand ? String(req.body.brand) : undefined,
        region: String(req.body.region ?? 'Hà Nội'),
        address: String(req.body.address ?? ''),
        latitude: req.body.latitude,
        longitude: req.body.longitude,
        hubHotelId: req.body.hubHotelId !== undefined ? (req.body.hubHotelId ? String(req.body.hubHotelId) : null) : undefined,
        googleConnectionId: req.body.googleConnectionId ? String(req.body.googleConnectionId) : null,
        googleAccountId: req.body.googleAccountId ? String(req.body.googleAccountId) : null,
        googleAccountRole: req.body.googleAccountRole,
        googleLocationId: req.body.googleLocationId ? String(req.body.googleLocationId) : null,
        googlePlaceId: req.body.googlePlaceId ? String(req.body.googlePlaceId) : null,
        actor: user,
      });
      await store.flushDatabase();
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/hotels/:hotelId', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống hoặc Vận hành Connector mới được chỉnh sửa mapping chi nhánh' });
      return;
    }
    try {
      const result = store.updateHotel(req.params.hotelId, {
        name: req.body.name !== undefined ? String(req.body.name) : undefined,
        region: req.body.region !== undefined ? String(req.body.region) : undefined,
        address: req.body.address !== undefined ? String(req.body.address) : undefined,
        latitude: req.body.latitude,
        longitude: req.body.longitude,
        hubHotelId:
          req.body.hubHotelId !== undefined ? (req.body.hubHotelId ? String(req.body.hubHotelId) : null) : undefined,
        status: req.body.status,
        googleConnectionId: req.body.googleConnectionId ? String(req.body.googleConnectionId) : undefined,
        googleAccountId: req.body.googleAccountId ? String(req.body.googleAccountId) : undefined,
        googleAccountRole: req.body.googleAccountRole,
        googleLocationId: req.body.googleLocationId ? String(req.body.googleLocationId) : undefined,
        googlePlaceId:
          req.body.googlePlaceId !== undefined
            ? req.body.googlePlaceId
              ? String(req.body.googlePlaceId)
              : null
            : undefined,
        actor: user,
      });
      await store.flushDatabase();
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/hotels/:hotelId', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được xóa chi nhánh' });
      return;
    }
    try {
      const result = await store.deleteHotel(req.params.hotelId, user);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/hotels', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được xóa toàn bộ chi nhánh' });
      return;
    }
    try {
      const result = await store.clearAllHotels(user);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/system/reload-from-db', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được đọc lại dữ liệu từ PostgreSQL' });
      return;
    }
    try {
      const result = await store.reloadFromDatabase(user);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/hotels/mapping-csv', (_req, res) => {
    const csv = store.exportBranchMappingCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="a25-branch-mapping-67.csv"');
    res.send(csv);
  });

  app.post('/api/hotels/mapping-csv', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được nhập CSV Mapping chi nhánh' });
      return;
    }
    try {
      const result = store.importBranchMappingCsv(String(req.body?.csvText ?? ''), user);
      await store.flushDatabase();
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hotels/:hotelId/test-access', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được kiểm thử quyền & Quota địa điểm' });
      return;
    }
    try {
      const result = await store.testLocationAccessAndQuota(req.params.hotelId, user);
      await store.flushDatabase();
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hotels/:hotelId/sync', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống hoặc Vận hành Connector mới được chạy đồng bộ' });
      return;
    }
    const gloc = store.googleLocations.find((l) => l.hotelId === req.params.hotelId);
    if (!gloc) {
      res.status(404).json({ error: 'Chưa cấu hình Google Location ID cho chi nhánh này' });
      return;
    }
    const job = await store.syncLocationReviews(gloc.id, 'MANUAL', user, {
      incremental: Boolean(req.body?.incremental),
    });
    await store.flushDatabase();
    res.json({ syncJob: job });
  });

  app.post('/api/sync/batch', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được chạy batchGetReviews' });
      return;
    }
    const hotelIds = Array.isArray(req.body?.hotelIds) ? (req.body.hotelIds as string[]) : undefined;
    const summary = await store.syncBatchReviews({
      hotelIds,
      triggerType: 'MANUAL',
      actor: user,
    });
    let hubDelivery = null;
    if (store.hubSync.isAutoPushReady() && (summary.insertedCount > 0 || summary.updatedCount > 0)) {
      const targetReviews =
        hotelIds && hotelIds.length > 0
          ? store.reviews.filter((r) => r.hotelId && hotelIds.includes(r.hotelId))
          : store.reviews;
      if (targetReviews.length > 0) {
        hubDelivery = await store.hubSync.pushReviews(store, targetReviews, user);
      }
    }
    await store.flushDatabase();
    res.json({ ...summary, hubDelivery });
  });

  app.post('/api/system/clear-reviews', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được xóa bộ đệm đánh giá' });
      return;
    }
    const result = await store.clearAllReviewsAndPayloads(user);
    res.json(result);
  });

  // --- GOOGLE POLICY GATE & RETENTION TTL PURGE (BA Mục 4.4, 6.3, Phụ lục 3) ---
  app.get('/api/policy', (_req, res) => {
    const nowMs = Date.now();
    const expiredReviews = store.reviews.filter(
      (r) => r.googleCacheExpiresAt && new Date(r.googleCacheExpiresAt).getTime() <= nowMs
    ).length;
    const expiredRawPayloads = store.rawPayloads.filter(
      (rp) => rp.expiresAt && new Date(rp.expiresAt).getTime() <= nowMs
    ).length;
    res.json({
      policy: store.policy,
      stats: {
        storedReviews: store.reviews.length,
        storedRawPayloads: store.rawPayloads.length,
        storedAiAnalyses: store.reviewAnalyses.length,
        expiredReviewsPendingPurge: expiredReviews,
        expiredRawPayloadsPendingPurge: expiredRawPayloads,
      },
    });
  });

  app.patch('/api/policy', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      logUnauthorizedAccess(store, user, 'UPDATE_GOOGLE_POLICY', 'GOOGLE_POLICY', 'policy', 'Chỉ SYSTEM_ADMIN được đổi Policy Gate');
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được thay đổi Cổng Chính sách Google' });
      return;
    }
    try {
      const updated = store.updatePolicy(req.body ?? {}, user);
      await store.flushDatabase();
      res.json({ policy: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/policy/run-purge', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Không có quyền chạy dọn dẹp dữ liệu hết hạn TTL' });
      return;
    }
    const result = await store.runRetentionPurge(user);
    await store.flushDatabase();
    res.json(result);
  });

  // --- A25 HUB 2-WAY INTEGRATION, RECONCILIATION & RETRY (BA Mục 7, F07) ---
  app.get('/api/hub/config', (_req, res) => {
    res.json({
      config: store.hubSync.getPublicConfig(),
      deliveryLogs: store.hubDeliveryLogs.slice(0, 50),
      sampleContract: store.hubSync.buildSampleContract(store),
    });
  });

  app.post('/api/hub/config', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được cấu hình đầu A25 Hub' });
      return;
    }
    const before = store.hubSync.getPublicConfig();
    const updated = store.hubSync.updateConfig({
      enabled: req.body.enabled,
      hubBaseUrl: req.body.hubBaseUrl,
      hubBranchesUrl: req.body.hubBranchesUrl,
      webhookUrl: req.body.webhookUrl,
      authType: req.body.authType,
      apiKeyHeaderName: req.body.apiKeyHeaderName,
      secretToken: req.body.secretToken,
      autoPushOnSync: req.body.autoPushOnSync ?? req.body.autoPushOnCollect,
    });
    store.appendAuditLog({
      actorUserId: user.id,
      actorRoleSnapshot: user.roles.join(','),
      action: 'A25_HUB_CONFIG_UPDATED',
      entityType: 'A25_HUB_INTEGRATION',
      entityId: 'config',
      beforeData: { enabled: before.enabled, webhookUrl: before.webhookUrl, autoPushOnSync: before.autoPushOnSync },
      afterData: {
        enabled: updated.enabled,
        webhookUrl: updated.webhookUrl,
        autoPushOnSync: updated.autoPushOnSync,
        hasSecret: updated.hasSecret,
      },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: req.ip || '127.0.0.1',
    });
    await store.flushDatabase();
    res.json({ config: updated });
  });

  app.post('/api/hub/sync-branches', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được đồng bộ danh mục chi nhánh từ A25 Hub' });
      return;
    }
    try {
      if (Array.isArray(req.body?.branches)) {
        const result = store.syncBranchesFromHubList(req.body.branches, user, {
          source: 'JSON_PAYLOAD',
          sourceUrl: null,
        });
        await store.flushDatabase();
        res.json({ result });
        return;
      }
      const customToken = req.body?.bearerToken ? String(req.body.bearerToken) : undefined;
      if (customToken && customToken.trim()) {
        store.hubSync.updateConfig({ secretToken: customToken.trim() });
      }
      const { sourceUrl, branches } = await store.hubSync.fetchBranchesFromHub(
        req.body?.branchesUrl ? String(req.body.branchesUrl) : undefined,
        customToken
      );
      const result = store.syncBranchesFromHubList(branches, user, {
        source: 'HUB_API',
        sourceUrl,
      });
      await store.flushDatabase();
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hub/test', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được Ping kiểm tra kết nối Hub' });
      return;
    }
    try {
      const delivery = await store.hubSync.sendTestPing(store, user);
      await store.flushDatabase();
      res.json({ delivery });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hub/push-reviews', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được đẩy dữ liệu sang A25 Hub' });
      return;
    }
    const hotelIds = Array.isArray(req.body?.hotelIds) ? (req.body.hotelIds as string[]) : null;
    const reviewsToPush = store.reviews.filter(
      (r) => !hotelIds || hotelIds.length === 0 || (r.hotelId && hotelIds.includes(r.hotelId))
    );
    if (reviewsToPush.length === 0) {
      res.status(400).json({ error: 'Chưa có đánh giá nào được đồng bộ từ Google Business Profile để đẩy sang Hub.' });
      return;
    }
    try {
      const delivery = await store.hubSync.pushReviews(store, reviewsToPush, user, 'REVIEWS_BATCH_SYNC');
      await store.flushDatabase();
      res.json({ delivery });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/hub/deliveries/:deliveryId/retry', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được thử gửi lại lượt lỗi' });
      return;
    }
    try {
      const delivery = await store.hubSync.retryDelivery(store, req.params.deliveryId, user);
      await store.flushDatabase();
      res.json({ delivery });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // BA Mục 7 (PA3) — Xuất file CSV chuyển tiếp cho A25 Hub (tôn trọng Policy Gate)
  app.get('/api/hub/export-pa3-csv', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được xuất file chuyển tiếp PA3' });
      return;
    }
    try {
      const { csv } = store.exportPa3HubCsv(user);
      await store.flushDatabase();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="a25-hub-pa3-reviews-export.csv"');
      res.send(csv);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- F06 PROGRAMMATIC METRICS & SNAPSHOTS (Gated strictly by allowHistoricalMetrics) ---
  app.get('/api/metrics/summary', (req, res) => {
    try {
      const summary = store.getMetricsSummaryF06({
        hotelId: req.query.hotelId ? String(req.query.hotelId) : undefined,
        fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
        toDate: req.query.toDate ? String(req.query.toDate) : undefined,
      });
      res.json(summary);
    } catch (err) {
      res.status(403).json({ error: (err as Error).message });
    }
  });

  // --- OPERATIONAL ALERTING (BA Mục 2.1 #7 & Mục 4 Bước 7) ---
  app.get('/api/alerts', (_req, res) => {
    res.json({
      config: store.alerts.getPublicConfig(),
      alerts: store.operationalAlerts.slice(0, 100),
    });
  });

  app.patch('/api/alerts/config', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được cấu hình cảnh báo vận hành' });
      return;
    }
    const updated = store.alerts.updateConfig({
      enabled: req.body.enabled,
      webhookUrl: req.body.webhookUrl,
      webhookSecret: req.body.webhookSecret,
      notifyOnSyncFailure: req.body.notifyOnSyncFailure,
      notifyOnAuthOrQuota: req.body.notifyOnAuthOrQuota,
      notifyOnHubFailure: req.body.notifyOnHubFailure,
    });
    store.appendAuditLog({
      actorUserId: user.id,
      actorRoleSnapshot: user.roles.join(','),
      action: 'ALERT_CONFIG_UPDATED',
      entityType: 'OPERATIONAL_ALERT',
      entityId: 'config',
      beforeData: null,
      afterData: { enabled: updated.enabled, hasWebhookSecret: updated.hasWebhookSecret },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: req.ip || '127.0.0.1',
    });
    await store.flushDatabase();
    res.json({ config: updated });
  });

  app.post('/api/alerts/test', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Không có quyền gửi cảnh báo thử nghiệm' });
      return;
    }
    const alert = await store.raiseOperationalAlert({
      category: 'TEST_ALERT',
      severity: 'WARNING',
      title: 'Kiểm tra kênh cảnh báo vận hành PCNTT',
      message: `Cảnh báo thử nghiệm do ${user.fullName} kích hoạt lúc ${new Date().toISOString()}.`,
      entityRef: 'test',
    });
    await store.flushDatabase();
    res.json({ alert });
  });

  app.post('/api/alerts/:alertId/ack', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được xác nhận đã xử lý cảnh báo' });
      return;
    }
    try {
      const alert = store.acknowledgeAlert(req.params.alertId, user);
      await store.flushDatabase();
      res.json({ alert });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  // --- GOOGLE CLOUD PUB/SUB REAL-TIME NOTIFICATIONS (BA Mục 6.1 [4]) ---
  app.get('/api/google-pubsub/config', (_req, res) => {
    res.json({ config: store.getPubSubPublicConfig() });
  });

  app.patch('/api/google-pubsub/config', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được cấu hình Google Cloud Pub/Sub' });
      return;
    }
    const config = store.updatePubSubConfig(req.body ?? {}, user);
    await store.flushDatabase();
    res.json({ config });
  });

  app.post('/api/google-pubsub/webhook', async (req, res) => {
    const providedToken = String(req.header('x-goog-pubsub-token') || req.query.token || '');
    try {
      const result = await store.handlePubSubNotification({ providedToken, body: req.body ?? {} });
      await store.flushDatabase();
      res.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      const code = msg.includes('token') ? 401 : 400;
      res.status(code).json({ error: msg });
    }
  });

  // --- CRON SCHEDULER, TECHNICAL LOGS & RAW PAYLOAD INSPECTOR (BA F09) ---
  app.get('/api/scheduler', (_req, res) => {
    res.json({ scheduler: store.schedulerConfig });
  });

  app.patch('/api/scheduler', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hoặc Vận hành Connector mới được chỉnh lịch chạy tự động' });
      return;
    }
    try {
      const updated = scheduler.updateConfig(req.body ?? {}, user);
      await store.flushDatabase();
      res.json({ scheduler: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/scheduler/run-now', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN', 'CONNECTOR_OPERATOR'])) {
      res.status(403).json({ error: 'Không có quyền kích hoạt chu kỳ đồng bộ' });
      return;
    }
    try {
      const run = await scheduler.runCycleNow(user);
      await store.flushDatabase();
      res.json({ run, scheduler: store.schedulerConfig });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/sync-jobs', (_req, res) => {
    const jobs = store.syncJobs.slice(0, 100).map((j) => {
      const loc = store.googleLocations.find((l) => l.id === j.googleLocationId);
      const hotel = loc?.hotelId ? store.hotels.find((h) => h.id === loc.hotelId) : null;
      return {
        ...j,
        hotelCode: hotel?.hotelCode ?? null,
        hotelName: hotel?.name ?? loc?.googleTitle ?? j.googleLocationId,
      };
    });
    res.json({ jobs });
  });

  app.get('/api/raw-payloads', (_req, res) => {
    res.json({
      allowRawPayloadStorage: store.policy.allowRawPayloadStorage,
      total: store.rawPayloads.length,
      payloads: store.rawPayloads.slice(0, 50),
    });
  });

  app.get('/api/audit-logs', (req, res) => {
    const scoped = filterAuditLogsForUser(req.currentUser);
    let logs = scoped.logs;
    const actionFilter = req.query.action ? String(req.query.action) : '';
    if (actionFilter) logs = logs.filter((l) => l.action.includes(actionFilter));
    res.json({
      scope: scoped.scope,
      scopeLabel: scoped.scopeLabel,
      totalVisible: logs.length,
      logs: logs.slice(0, 150).map((l) => ({
        ...l,
        actorName: l.actorUserId
          ? store.users.find((u) => u.id === l.actorUserId)?.fullName ?? l.actorUserId
          : 'Hệ thống tự động',
      })),
    });
  });

  // --- PCNTT ADMIN USERS (3 technical roles) ---
  app.get('/api/admin/users', (req, res) => {
    if (!hasAnyRole(req.currentUser, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được quản lý tài khoản PCNTT' });
      return;
    }
    res.json({ users: store.users });
  });

  app.post('/api/admin/users', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được tạo tài khoản mới' });
      return;
    }
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const fullName = String(req.body.fullName ?? '').trim();
    const employeeCode = String(req.body.employeeCode ?? '').trim() || `A25-IT-${Date.now().toString().slice(-3)}`;
    const password = String(req.body.password ?? '');
    const roles: RoleCode[] =
      Array.isArray(req.body.roles) && req.body.roles.length > 0
        ? (req.body.roles as RoleCode[])
        : ['CONNECTOR_OPERATOR'];

    if (!email || !email.includes('@') || !fullName) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ Email hợp lệ và Họ tên nhân sự' });
      return;
    }
    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(400).json({ error: `Email "${email}" đã tồn tại trong hệ thống` });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Mật khẩu khởi tạo phải có tối thiểu 6 ký tự' });
      return;
    }

    const newUser: User = {
      id: `user-${crypto.randomUUID().slice(0, 8)}`,
      employeeCode,
      email,
      fullName,
      department: String(req.body.department ?? 'PCNTT'),
      authProvider: 'LOCAL',
      isActive: true,
      roles,
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
    };
    store.users.push(newUser);
    store.auth.setUserPassword(newUser.id, password);

    store.appendAuditLog({
      actorUserId: user.id,
      actorRoleSnapshot: user.roles.join(','),
      action: 'USER_CREATED',
      entityType: 'USER',
      entityId: newUser.id,
      beforeData: null,
      afterData: { email: newUser.email, roles: newUser.roles },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: req.ip || '127.0.0.1',
    });
    await store.flushDatabase();
    res.status(201).json({ user: newUser });
  });

  app.patch('/api/admin/users/:userId', async (req, res) => {
    const user = req.currentUser;
    if (!hasAnyRole(user, ['SYSTEM_ADMIN'])) {
      res.status(403).json({ error: 'Chỉ Quản trị hệ thống (SYSTEM_ADMIN) mới được sửa phân quyền' });
      return;
    }
    const target = store.users.find((u) => u.id === req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản' });
      return;
    }
    const before = { roles: target.roles, isActive: target.isActive };
    if (Array.isArray(req.body.roles) && req.body.roles.length > 0) target.roles = req.body.roles as RoleCode[];
    if (typeof req.body.isActive === 'boolean') target.isActive = req.body.isActive;

    store.appendAuditLog({
      actorUserId: user.id,
      actorRoleSnapshot: user.roles.join(','),
      action: 'USER_ROLE_CHANGED',
      entityType: 'USER',
      entityId: target.id,
      beforeData: before,
      afterData: { roles: target.roles, isActive: target.isActive },
      status: 'SUCCESS',
      errorDetail: null,
      ipAddress: '127.0.0.1',
    });
    await store.flushDatabase();
    res.json({ user: target });
  });

  return { app, store, scheduler };
}

const isMain = Boolean(process.argv[1] && /[\\/]index\.(ts|js)$/.test(process.argv[1]));
if (isMain) {
  const PORT = Number(process.env.PORT || 4000);
  const pgStore = new PrototypeStore();
  createApp(pgStore).then(async ({ app }) => {
    const dbStatus = await pgStore.getDatabaseStatus();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(
        `[A25 GBP Connector Backend] API listening on http://0.0.0.0:${PORT} (db=${dbStatus.engine}:${dbStatus.connected ? dbStatus.databaseName : 'disconnected'}, mode=${pgStore.googleAuth.getMode()}, hotels=${pgStore.hotels.length}, reviews=${pgStore.reviews.length}, policyLongTerm=${pgStore.policy.allowLongTermStorage}, policyAI=${pgStore.policy.allowAiProcessing})`
      );
    });
  });
}
