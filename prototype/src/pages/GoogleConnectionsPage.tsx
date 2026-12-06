import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2Off,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, formatDateVn } from '../api';
import { notify } from '../components/ToastContainer';
import { PaginationBar } from '../components/PaginationBar';
import type { GoogleConnection, RoleCode } from '../../server/types';

interface GooglePublicConfig {
  mode: 'REAL';
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  frontendUrl: string;
  connectedAccountCount: number;
  connectedEmails: string[];
}

interface ConnectionRow extends GoogleConnection {
  hasRefreshToken: boolean;
  tokenExpiresAt: string | null;
  isOAuthTokenReady: boolean;
  locationCount: number;
}

interface Props {
  userRoles: RoleCode[];
}

export const GoogleConnectionsPage: React.FC<Props> = ({ userRoles }) => {
  const [config, setConfig] = useState<GooglePublicConfig | null>(null);
  const [connections, setConnections] = useState<ConnectionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyConnId, setBusyConnId] = useState<string | null>(null);

  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectUri, setRedirectUri] = useState('');
  const [newAccountLabel, setNewAccountLabel] = useState('');
  const [connPage, setConnPage] = useState(1);
  const [connPageSize, setConnPageSize] = useState(10);

  const isAdmin = userRoles.includes('SYSTEM_ADMIN');
  const canOperate = isAdmin || userRoles.includes('CONNECTOR_OPERATOR');

  const loadData = async (silent = false) => {
    setLoading(true);
    try {
      const res = await apiFetch<{ config: GooglePublicConfig; connections: ConnectionRow[] }>('/api/google-config');
      setConfig(res.config);
      setConnections(res.connections);
      setClientId(res.config.clientId);
      setRedirectUri(res.config.redirectUri);
      if (!silent) {
        notify.info('Đã tải cấu hình Google OAuth 2.0', `Hiện có ${res.connections.length} tài khoản kết nối.`);
      }
    } catch (err) {
      notify.error('Không tải được cấu hình Google', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(true);
  }, []);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ config: GooglePublicConfig }>('/api/google-config', {
        method: 'POST',
        body: JSON.stringify({
          clientId,
          clientSecret: clientSecret.trim() ? clientSecret.trim() : undefined,
          redirectUri,
        }),
      });
      setConfig(res.config);
      setClientSecret('');
      notify.success('Lưu cấu hình Google Cloud Project thành công', 'Sẵn sàng kết nối tài khoản Google Business Profile OAuth 2.0.');
      await loadData(true);
    } catch (err) {
      notify.error('Lưu cấu hình Google thất bại', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleConnectNewAccount = async () => {
    try {
      const query = newAccountLabel.trim() ? `?label=${encodeURIComponent(newAccountLabel.trim())}` : '';
      const res = await apiFetch<{ url: string }>(`/api/google-oauth/authorize-url${query}`);
      notify.info('Đang chuyển hướng sang trang cấp quyền Google OAuth 2.0...', 'Hãy đăng nhập bằng tài khoản Google quản lý cụm cơ sở A25.');
      window.location.href = res.url;
    } catch (err) {
      notify.error('Không tạo được link OAuth 2.0', (err as Error).message);
    }
  };

  const handleDiscoverLocations = async (conn: ConnectionRow) => {
    setBusyConnId(conn.id);
    try {
      const res = await apiFetch<{
        accountsFound: number;
        locationsDiscovered: number;
        newHotelsCreated: number;
        mappedToExistingHotels: number;
        skippedClosedPermanently?: number;
      }>(`/api/google-connections/${encodeURIComponent(conn.id)}/discover`, { method: 'POST' });
      notify.success(
        `Quét địa điểm hoàn tất (${conn.googleAccountEmail})`,
        `Tìm thấy ${res.accountsFound} nhóm Google, ${res.locationsDiscovered} địa điểm hoạt động (Tự khớp A25 Hub: ${res.mappedToExistingHotels}, Tạo mới: ${res.newHotelsCreated}${res.skippedClosedPermanently ? `, Bỏ qua đóng vĩnh viễn: ${res.skippedClosedPermanently}` : ''}).`
      );
      await loadData(true);
    } catch (err) {
      notify.error('Quét địa điểm thất bại', (err as Error).message);
    } finally {
      setBusyConnId(null);
    }
  };

  const handleDisconnect = async (conn: ConnectionRow) => {
    if (!window.confirm(`Thu hồi OAuth token và ngắt kết nối tài khoản "${conn.googleAccountEmail}"?`)) {
      return;
    }
    setBusyConnId(conn.id);
    try {
      await apiFetch(`/api/google-connections/${encodeURIComponent(conn.id)}/disconnect`, { method: 'POST' });
      notify.warning('Đã ngắt kết nối tài khoản Google', `${conn.googleAccountEmail} đã được thu hồi token an toàn.`);
      await loadData(true);
    } catch (err) {
      notify.error('Ngắt kết nối thất bại', (err as Error).message);
    } finally {
      setBusyConnId(null);
    }
  };

  if (loading && !config) {
    return <div className="p-6 text-sm text-slate-500">Đang tải cấu hình Google Business Profile OAuth 2.0...</div>;
  }

  const totalConnPages = Math.max(1, Math.ceil(connections.length / connPageSize));
  const safeConnPage = Math.min(connPage, totalConnPages);
  const paginatedConnections = connections.slice((safeConnPage - 1) * connPageSize, safeConnPage * connPageSize);

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Tài khoản Google Maps (Quản lý hồ sơ khách sạn)</h1>
          <p className="text-xs text-slate-500 mt-1">
            Kết nối các tài khoản Gmail đang quản lý Google Maps của các cơ sở A25 — không cần chia sẻ mật khẩu giữa các chi nhánh
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadData(false)}
          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 hover:border-slate-300 shadow-2xs transition inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Cập nhật
        </button>
      </div>

      {/* Collapsible Shared Google Cloud Project OAuth Form (STRICTLY SYSTEM_ADMIN ONLY) */}
      {isAdmin && (
        <details className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden" open={!config?.hasClientSecret}>
          <summary className="px-5 py-3.5 cursor-pointer flex items-center justify-between bg-gradient-to-r from-slate-50 to-[#fcfaf5] hover:bg-slate-100/70 transition">
            <div className="flex items-center gap-2 font-semibold text-xs text-slate-800">
              <KeyRound className="w-4 h-4 text-[#8b1e24]" />
              Cài đặt kỹ thuật kết nối Google Cloud (Chỉ hiện với Admin hệ thống — bấm để mở/đóng)
            </div>
            <span className="text-[11px] font-mono bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full text-emerald-800">
              Google Business Profile API (OAuth 2.0 chính thức)
            </span>
          </summary>
          <form onSubmit={handleSaveConfig} className="p-5 space-y-4 border-t border-slate-200">

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="md:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">Authorized Redirect URI</label>
            <input
              disabled={!isAdmin}
              value={redirectUri}
              onChange={(e) => setRedirectUri(e.target.value)}
              placeholder="http://localhost:4000/api/google-oauth/callback"
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/25 focus:border-[#8b1e24]"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Google OAuth Client ID</label>
            <input
              disabled={!isAdmin}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="xxxx.apps.googleusercontent.com"
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/25 focus:border-[#8b1e24]"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Google OAuth Client Secret{' '}
              {config?.hasClientSecret && (
                <span className="text-emerald-700 font-normal">(Đã lưu mã hóa AES-256-GCM)</span>
              )}
            </label>
            <input
              disabled={!isAdmin}
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={config?.hasClientSecret ? 'Để trống nếu giữ nguyên Secret hiện tại' : 'Nhập GOCSPX-...'}
              className="w-full px-3.5 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/25 focus:border-[#8b1e24]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Refresh Token & Client Secret được mã hóa AES-256-GCM trong PostgreSQL, tuyệt đối không trả về giao diện.
          </div>
          {isAdmin && (
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#8b1e24] text-white text-xs font-semibold hover:bg-[#6c1419] disabled:opacity-50 shadow-sm transition inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Đang lưu...' : 'Lưu cài đặt kỹ thuật'}
            </button>
          )}
        </div>
        </form>
      </details>
      )}

      {/* Multi-Account OAuth Connections Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-sm text-slate-900">
              Danh sách tài khoản Google đang cấp quyền ({connections.length})
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Mỗi chi nhánh gọi Google API bằng đúng Refresh Token của tài khoản Google quản lý chi nhánh đó.
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
              <input
                value={newAccountLabel}
                onChange={(e) => setNewAccountLabel(e.target.value)}
                placeholder="Nhãn cụm (VD: Cụm Miền Nam)"
                className="px-3.5 py-2 text-xs border border-slate-300 rounded-xl w-full sm:w-48 bg-white focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/25 focus:border-[#8b1e24]"
              />
              <button
                type="button"
                onClick={handleConnectNewAccount}
                className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shadow-sm transition inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Kết nối thêm tài khoản Google (OAuth 2.0)
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-xs text-left">
            <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">Nhãn cụm cơ sở</th>
                <th className="px-4 py-3 font-semibold">Tài khoản Gmail quản lý Maps</th>
                {isAdmin && <th className="px-4 py-3 font-semibold">Google Account ID</th>}
                <th className="px-4 py-3 font-semibold">Số cơ sở</th>
                <th className="px-4 py-3 font-semibold">Trạng thái</th>
                <th className="px-4 py-3 font-semibold text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedConnections.map((conn) => (
                <tr key={conn.id} className="hover:bg-rose-50/25 transition-colors">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{conn.label}</div>
                    {isAdmin && <div className="font-mono text-[10px] text-slate-500">{conn.id}</div>}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-800">{conn.googleAccountEmail}</td>
                  {isAdmin && (
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{conn.googleAccountId || '—'}</td>
                  )}
                  <td className="px-4 py-3 font-semibold text-slate-800">{conn.locationCount} địa điểm</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        conn.status === 'ACTIVE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : conn.status === 'TOKEN_EXPIRED' || conn.status === 'REVOKED'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      {conn.status}
                    </span>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      Kết nối: {formatDateVn(conn.createdAt)}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {canOperate && (
                        <button
                          type="button"
                          disabled={busyConnId === conn.id}
                          onClick={() => handleDiscoverLocations(conn)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Search className="w-3.5 h-3.5" />
                          Quét địa điểm
                        </button>
                      )}
                      {isAdmin && conn.status !== 'DISCONNECTED' && (
                        <button
                          type="button"
                          disabled={busyConnId === conn.id}
                          onClick={() => handleDisconnect(conn)}
                          className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Link2Off className="w-3.5 h-3.5" />
                          Thu hồi
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {connections.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                    Chưa có tài khoản Google nào được kết nối.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          totalItems={connections.length}
          currentPage={safeConnPage}
          pageSize={connPageSize}
          onPageChange={setConnPage}
          onPageSizeChange={setConnPageSize}
          pageSizeOptions={[10, 20, 50]}
          itemLabel="tài khoản Google"
        />
      </div>
    </div>
  );
};
