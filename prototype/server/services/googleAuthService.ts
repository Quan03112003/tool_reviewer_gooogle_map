import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GbpApiError } from '../adapters/gbpAdapter.js';

export interface GoogleAccountTokenMeta {
  connectionId: string;
  email: string;
  label: string;
  hasRefreshToken: boolean;
  isConnected: boolean;
  tokenExpiresAt: string | null;
}

export interface GoogleOAuthConfigState {
  mode: 'REAL';
  clientId: string;
  redirectUri: string;
  frontendUrl: string;
  scopes: string;
  hasClientSecret: boolean;
  connectedAccountCount: number;
  accounts: GoogleAccountTokenMeta[];
}

interface StoredAccountToken {
  connectionId: string;
  email: string;
  label: string;
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiresAtMs: number | null;
}

const DEFAULT_SCOPES =
  'https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/userinfo.email';

function loadLocalEnvFiles() {
  const cwd = process.cwd();
  for (const fileName of ['.env', '.env.local']) {
    const filePath = path.join(cwd, fileName);
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

/**
 * Multi-Account Google OAuth 2.0 Service (BA Mục 3.1, 3.2, Phụ lục 1C):
 * - Uses 1 shared A25 Google Cloud Project (clientId + clientSecret).
 * - Supports N simultaneous Google accounts managing different branches/Location Groups.
 * - Each connectionId holds its own encrypted refresh_token/access_token in PostgreSQL app_settings.
 */
export class GoogleAuthService {
  private readonly mode = 'REAL' as const;
  private clientId = '';
  private clientSecret = '';
  private redirectUri = 'http://localhost:4000/api/google-oauth/callback';
  private frontendUrl = 'http://localhost:5173';
  private tokensByConnId = new Map<string, StoredAccountToken>();
  private pendingStates = new Map<string, { createdAt: number; actorUserId: string; label?: string }>();

  constructor() {
    loadLocalEnvFiles();
    this.clientId = process.env.GOOGLE_CLIENT_ID ?? '';
    this.clientSecret = process.env.GOOGLE_CLIENT_SECRET ?? '';
    this.redirectUri =
      process.env.GOOGLE_REDIRECT_URI || 'http://localhost:4000/api/google-oauth/callback';
    this.frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

    if (process.env.GOOGLE_REFRESH_TOKEN) {
      this.tokensByConnId.set('conn-a25-env', {
        connectionId: 'conn-a25-env',
        email: process.env.GOOGLE_ACCOUNT_EMAIL || 'env-oauth@a25hotels.vn',
        label: 'Google Business Profile (ENV OAuth)',
        accessToken: null,
        refreshToken: process.env.GOOGLE_REFRESH_TOKEN,
        tokenExpiresAtMs: null,
      });
    }
  }

  public getPublicConfig(): GoogleOAuthConfigState {
    const accounts: GoogleAccountTokenMeta[] = Array.from(this.tokensByConnId.values()).map((t) => ({
      connectionId: t.connectionId,
      email: t.email,
      label: t.label,
      hasRefreshToken: Boolean(t.refreshToken),
      isConnected: Boolean(t.refreshToken || t.accessToken),
      tokenExpiresAt: t.tokenExpiresAtMs ? new Date(t.tokenExpiresAtMs).toISOString() : null,
    }));

    return {
      mode: this.mode,
      clientId: this.clientId,
      redirectUri: this.redirectUri,
      frontendUrl: this.frontendUrl,
      scopes: DEFAULT_SCOPES,
      hasClientSecret: this.clientSecret.length > 0,
      connectedAccountCount: accounts.filter((a) => a.isConnected).length,
      accounts,
    };
  }

  public getMode(): 'REAL' {
    return this.mode;
  }

  public getFrontendUrl(): string {
    return this.frontendUrl;
  }

  public getAccountTokenMeta(connectionId: string): GoogleAccountTokenMeta | null {
    const t = this.tokensByConnId.get(connectionId);
    if (!t) return null;
    return {
      connectionId: t.connectionId,
      email: t.email,
      label: t.label,
      hasRefreshToken: Boolean(t.refreshToken),
      isConnected: Boolean(t.refreshToken || t.accessToken),
      tokenExpiresAt: t.tokenExpiresAtMs ? new Date(t.tokenExpiresAtMs).toISOString() : null,
    };
  }

  public updateConfig(params: {
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
  }) {
    if (params.clientId !== undefined) {
      this.clientId = params.clientId.trim();
    }
    if (params.clientSecret !== undefined && params.clientSecret.trim() !== '') {
      this.clientSecret = params.clientSecret.trim();
    }
    if (params.redirectUri !== undefined && params.redirectUri.trim() !== '') {
      this.redirectUri = params.redirectUri.trim();
    }
    return this.getPublicConfig();
  }

  public buildAuthorizeUrl(actorUserId: string, label?: string): { url: string; state: string } {
    if (!this.clientId || !this.clientSecret) {
      throw new Error(
        'Vui lòng nhập đầy đủ Google OAuth Client ID và Client Secret (từ Google Cloud Project của A25) trước khi kết nối tài khoản Google.'
      );
    }

    const state = crypto.randomBytes(24).toString('hex');
    this.pendingStates.set(state, {
      createdAt: Date.now(),
      actorUserId,
      label: label?.trim() || undefined,
    });

    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const [k, v] of this.pendingStates.entries()) {
      if (v.createdAt < cutoff) this.pendingStates.delete(k);
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: DEFAULT_SCOPES,
      access_type: 'offline',
      prompt: 'consent select_account',
      state,
    });

    return {
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state,
    };
  }

  /**
   * Register/update an OAuth account token directly (used by OAuth callback & automated multi-account QA)
   */
  public registerAuthorizedAccount(params: {
    email: string;
    label?: string;
    accessToken: string;
    refreshToken?: string | null;
    expiresInSec?: number;
  }): { connectionId: string; email: string; label: string } {
    const cleanEmail = params.email.trim().toLowerCase();
    const existing = Array.from(this.tokensByConnId.values()).find(
      (t) => t.email.toLowerCase() === cleanEmail
    );
    const connectionId =
      existing?.connectionId ??
      `conn-oauth-${crypto.createHash('sha1').update(cleanEmail).digest('hex').slice(0, 10)}`;

    const label = params.label?.trim() || existing?.label || `Google Business (${cleanEmail})`;
    this.tokensByConnId.set(connectionId, {
      connectionId,
      email: cleanEmail,
      label,
      accessToken: params.accessToken,
      refreshToken: params.refreshToken ?? existing?.refreshToken ?? null,
      tokenExpiresAtMs: Date.now() + (params.expiresInSec ?? 3500) * 1000,
    });

    return { connectionId, email: cleanEmail, label };
  }

  public async handleOAuthCallback(params: {
    code: string;
    state: string;
  }): Promise<{ connectionId: string; email: string; label: string; actorUserId: string }> {
    const stateRecord = this.pendingStates.get(params.state);
    if (!stateRecord) {
      throw new Error('Mã xác thực state OAuth không hợp lệ hoặc đã hết hạn. Vui lòng thử kết nối lại.');
    }
    this.pendingStates.delete(params.state);

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: params.code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenData.access_token) {
      throw new Error(
        `Trao đổi OAuth Token thất bại: ${tokenData.error_description || tokenData.error || tokenRes.status}`
      );
    }

    let email = `google-account-${Date.now().toString().slice(-4)}@a25hotels.vn`;
    try {
      const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (userInfoRes.ok) {
        const info = (await userInfoRes.json()) as { email?: string };
        if (info.email) email = info.email;
      }
    } catch {
      // fallback email
    }

    const reg = this.registerAuthorizedAccount({
      email,
      label: stateRecord.label,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token ?? null,
      expiresInSec: tokenData.expires_in ?? 3500,
    });

    return { ...reg, actorUserId: stateRecord.actorUserId };
  }

  public async getValidAccessToken(connectionId: string): Promise<string> {
    const entry = this.tokensByConnId.get(connectionId);
    if (!entry) {
      throw new GbpApiError(
        401,
        'UNAUTHENTICATED',
        `Kết nối Google "${connectionId}" chưa được ủy quyền OAuth 2.0. Vui lòng thêm/kết nối tài khoản này ở Màn hình 2.`
      );
    }

    if (
      entry.accessToken &&
      entry.tokenExpiresAtMs &&
      Date.now() < entry.tokenExpiresAtMs - 60_000
    ) {
      return entry.accessToken;
    }

    if (!entry.refreshToken) {
      throw new GbpApiError(
        401,
        'UNAUTHENTICATED',
        `Tài khoản Google "${entry.email}" thiếu Refresh Token. Vui lòng ủy quyền lại OAuth 2.0.`
      );
    }

    if (!this.clientId || !this.clientSecret) {
      throw new GbpApiError(
        401,
        'UNAUTHENTICATED',
        'Thiếu GOOGLE_CLIENT_ID hoặc GOOGLE_CLIENT_SECRET của A25 Cloud Project để làm mới Access Token.'
      );
    }

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.clientId,
        client_secret: this.clientSecret,
        refresh_token: entry.refreshToken,
        grant_type: 'refresh_token',
      }),
    });

    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!res.ok || !data.access_token) {
      throw new GbpApiError(
        401,
        'UNAUTHENTICATED',
        `Làm mới Access Token cho ${entry.email} thất bại: ${data.error_description || data.error || res.status}`
      );
    }

    entry.accessToken = data.access_token;
    entry.tokenExpiresAtMs = Date.now() + (data.expires_in ?? 3500) * 1000;
    return data.access_token;
  }

  public disconnectConnection(connectionId: string) {
    this.tokensByConnId.delete(connectionId);
    return this.getPublicConfig();
  }

  public exportPersistedState() {
    return {
      mode: this.mode,
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      redirectUri: this.redirectUri,
      frontendUrl: this.frontendUrl,
      accounts: Array.from(this.tokensByConnId.values()),
    };
  }

  public importPersistedState(state: {
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
    frontendUrl?: string;
    accounts?: StoredAccountToken[];
  }) {
    if (state.clientId) this.clientId = state.clientId;
    if (state.clientSecret) this.clientSecret = state.clientSecret;
    if (state.redirectUri) this.redirectUri = state.redirectUri;
    if (state.frontendUrl) this.frontendUrl = state.frontendUrl;
    if (Array.isArray(state.accounts)) {
      this.tokensByConnId.clear();
      for (const acc of state.accounts) {
        if (acc.connectionId) this.tokensByConnId.set(acc.connectionId, acc);
      }
    }
  }
}
