import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  Database,
  PieChart as PieChartIcon,
  Play,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatDateVn } from '../api';
import { notify } from '../components/ToastContainer';
import type {
  AuditLog,
  GooglePolicyConfig,
  HubDeliveryLog,
  OperationalAlert,
  RoleCode,
  SchedulerConfig,
  SyncJob,
} from '../../server/types';

interface OverviewResponse {
  database: {
    engine: string;
    connected: boolean;
    databaseName: string | null;
    hostPreview: string | null;
    lastPersistedAt: string | null;
    lastError: string | null;
    tableCounts?: Record<string, number>;
  };
  googleConfig: {
    mode: 'REAL';
    connectedAccountCount: number;
    connectedEmails: string[];
  };
  hubConfig: {
    enabled: boolean;
    webhookUrl: string;
    autoPushOnSync: boolean;
  };
  policy: GooglePolicyConfig;
  scheduler: SchedulerConfig;
  metrics: {
    totalHotels: number;
    mappedHubHotels: number;
    totalConnections: number;
    totalLocations: number;
    activeLocations: number;
    authErrorLocations: number;
    totalRawPayloads: number;
    totalReviews: number;
    totalAiAnalyses: number;
    totalSyncJobs: number;
    totalHubDeliveries: number;
    failedDeliveries: number;
    totalMetricSnapshots: number;
    openAlertsCount: number;
  };
  dashboard?: {
    regionBreakdown: Array<{ region: string; total: number; mappedHub: number; mappedGoogle: number }>;
    mappingSummary: {
      totalHotels: number;
      bothMapped: number;
      hubOnly: number;
      googleOnly: number;
      unmapped: number;
      hubCoveragePct: number;
      googleCoveragePct: number;
    };
    syncBreakdown: {
      success: number;
      partial: number;
      failed: number;
      totalFetched: number;
      totalInserted: number;
      totalUpdated: number;
    };
    hubBreakdown: {
      success: number;
      partial: number;
      failed: number;
      totalSent: number;
      totalAccepted: number;
    };
    auditScope: {
      scope: 'ALL' | 'AUDITOR_AND_OPERATOR' | 'SELF_ONLY';
      scopeLabel: string;
      visibleCount: number;
      recentLogs: Array<AuditLog & { actorName: string }>;
    };
  };
  recentSyncJobs: SyncJob[];
  recentDeliveries: HubDeliveryLog[];
  recentAlerts: OperationalAlert[];
}

interface Props {
  userRoles: RoleCode[];
  onNavigate: (tab: string) => void;
  christmasEnabled?: boolean;
}

export const OverviewPage: React.FC<Props> = ({ userRoles, onNavigate, christmasEnabled = true }) => {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const isAdmin = userRoles.includes('SYSTEM_ADMIN');
  const canOperate = isAdmin || userRoles.includes('CONNECTOR_OPERATOR');

  const loadOverview = async (silent = false) => {
    setLoading(true);
    try {
      const res = await apiFetch<OverviewResponse>('/api/overview');
      setData(res);
      if (!silent) {
        notify.info('Đã cập nhật số liệu mới nhất', `Hiện có ${res.metrics.totalHotels} chi nhánh và ${res.metrics.totalReviews} đánh giá.`);
      }
    } catch (err) {
      notify.error('Không tải được dữ liệu tổng quan', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview(true);
  }, []);

  const handleRunBatchSync = async () => {
    setBusyAction('batch');
    try {
      const res = await apiFetch<{
        totalLocations: number;
        batchApiCalls: number;
        insertedCount: number;
        updatedCount: number;
        errorCount: number;
      }>('/api/sync/batch', { method: 'POST', body: JSON.stringify({}) });
      notify.success(
        'Chạy batchGetReviews hoàn tất',
        `${res.totalLocations} địa điểm (${res.batchApiCalls} lô) — Thêm mới: ${res.insertedCount}, Cập nhật: ${res.updatedCount}, Lỗi: ${res.errorCount}.`
      );
      await loadOverview(true);
    } catch (err) {
      notify.error('Chạy batchGetReviews thất bại', (err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunSchedulerNow = async () => {
    setBusyAction('cron');
    try {
      const res = await apiFetch<{
        run: {
          summary: string;
          status: string;
        };
      }>('/api/scheduler/run-now', { method: 'POST' });
      notify.success('Đã chạy 1 chu kỳ Cron đầy đủ', res.run.summary || `Trạng thái: ${res.run.status}`);
      await loadOverview(true);
    } catch (err) {
      notify.error('Chạy chu kỳ Cron thất bại', (err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunPurge = async () => {
    setBusyAction('purge');
    try {
      const res = await apiFetch<{
        purgedReviews: number;
        purgedRawPayloads: number;
        skippedLongTerm: boolean;
      }>('/api/policy/run-purge', { method: 'POST' });
      notify.success(
        'Đã chạy dọn dẹp TTL tự động',
        res.skippedLongTerm
          ? 'Đang bật chế độ lưu trữ dài hạn nên không có dữ liệu bị xóa theo TTL.'
          : `Xóa ${res.purgedReviews} đánh giá hết hạn và ${res.purgedRawPayloads} raw JSON payload.`
      );
      await loadOverview(true);
    } catch (err) {
      notify.error('Dọn dẹp TTL thất bại', (err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAckAlert = async (alertId: string) => {
    setBusyAction(`ack-${alertId}`);
    try {
      await apiFetch(`/api/alerts/${encodeURIComponent(alertId)}/ack`, { method: 'POST' });
      notify.success('Đã xác nhận xử lý cảnh báo', `Mã cảnh báo: ${alertId}`);
      await loadOverview(true);
    } catch (err) {
      notify.error('Xác nhận cảnh báo thất bại', (err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !data) {
    return <div className="p-6 text-sm text-slate-500">Đang tải trạng thái A25 GBP Connector...</div>;
  }
  if (!data) return null;

  const { database, metrics, policy, scheduler, googleConfig, hubConfig, dashboard } = data;

  const mappingPieData = dashboard
    ? [
        { name: 'Đủ Hub & Google Maps', value: dashboard.mappingSummary.bothMapped, color: '#15803d' },
        { name: 'Chỉ gắn A25 Hub', value: dashboard.mappingSummary.hubOnly, color: '#2563eb' },
        { name: 'Chỉ gắn Google Maps', value: dashboard.mappingSummary.googleOnly, color: '#d4a646' },
        { name: 'Chưa liên kết', value: dashboard.mappingSummary.unmapped, color: '#cbd5e1' },
      ].filter((item) => item.value > 0)
    : [];

  const regionChartData = (dashboard?.regionBreakdown ?? []).slice(0, 7);

  return (
    <div className="space-y-5">
      {/* Header + Quick Actions */}
      <div
        className={`rounded-2xl p-4 sm:p-5 border shadow-sm flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3.5 transition-colors a25-fade-up ${
          christmasEnabled
            ? 'bg-gradient-to-r from-white via-[#fffdf7] to-rose-50/60 border-[#d4a646]/35 a25-festive-shimmer'
            : 'bg-white border-slate-200/80'
        }`}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Dashboard & Tổng quan vận hành</h1>
            {christmasEnabled && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#8b1e24]/10 text-[#8b1e24] border border-[#d4a646]/40">
                <Sparkles className="w-3 h-3 text-[#b8861e]" /> Mùa Giáng sinh A25
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Theo dõi tình trạng lấy đánh giá từ Google Maps và gửi tự động sang A25 Hotel Hub (dễ dùng cho mọi phòng ban)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => loadOverview(false)}
            className="flex-1 sm:flex-initial justify-center px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 hover:border-slate-300 shadow-2xs transition inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Cập nhật số liệu
          </button>
          {canOperate && (
            <>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleRunBatchSync}
                className={`flex-1 sm:flex-initial justify-center px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1.5 shadow-sm hover:shadow transition ${
                  christmasEnabled
                    ? 'bg-gradient-to-r from-[#8b1e24] to-[#a6262e] hover:from-[#75181d] hover:to-[#8b1e24]'
                    : 'bg-[#8b1e24] hover:bg-[#6c1419]'
                }`}
              >
                <Play className="w-3.5 h-3.5" />
                {busyAction === 'batch' ? 'Đang lấy đánh giá...' : 'Lấy đánh giá Google mới nhất'}
              </button>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleRunSchedulerNow}
                    className={`flex-1 sm:flex-initial justify-center px-3.5 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50 inline-flex items-center gap-1.5 shadow-2xs transition ${
                      christmasEnabled
                        ? 'bg-[#123524] hover:bg-[#0d281b]'
                        : 'bg-slate-800 hover:bg-slate-900'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {busyAction === 'cron' ? 'Đang chạy...' : 'Chạy đồng bộ trọn gói'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleRunPurge}
                    className="flex-1 sm:flex-initial justify-center px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50 transition inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {busyAction === 'purge' ? 'Đang dọn...' : 'Dọn dữ liệu quá hạn'}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Friendly 3-Step Quick Guide for Non-Technical Staff */}
      <div
        className={`rounded-2xl p-5 space-y-3.5 border shadow-sm ${
          christmasEnabled
            ? 'bg-gradient-to-br from-[#8b1e24]/[0.05] via-white to-[#123524]/[0.06] border-[#d4a646]/35'
            : 'bg-gradient-to-r from-rose-50/70 via-white to-amber-50/60 border-rose-200/80'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold text-[#8b1e24] flex items-center gap-2">
            <span>Hướng dẫn nhanh 3 bước cho người mới (Không cần hiểu kỹ thuật)</span>
          </div>
          <span className="text-[11px] text-slate-600 bg-white/80 px-2.5 py-1 rounded-full border border-slate-200/70">
            Nhân sự CSKH xem và trả lời đánh giá trực tiếp trên <strong className="text-slate-800">hub.a25hotels.vn</strong>
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
          <div className="bg-white/95 rounded-xl border border-slate-200/80 p-4 flex flex-col justify-between gap-3 shadow-2xs hover:shadow-md hover:-translate-y-0.5 hover:border-[#8b1e24]/30 transition-all">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#8b1e24] text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-xs">
                  1
                </span>
                <div className="font-bold text-slate-900">Kiểm tra tài khoản Google</div>
              </div>
              <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                Đảm bảo các Gmail quản lý Google Maps của khách sạn A25 đều đang ở trạng thái <strong>Hoạt động</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('google')}
              className="w-fit text-[11px] font-semibold text-[#8b1e24] hover:text-[#6c1419] inline-flex items-center gap-1 group"
            >
              Mở mục 2. Tài khoản Google Maps
              <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
          <div className="bg-white/95 rounded-xl border border-slate-200/80 p-4 flex flex-col justify-between gap-3 shadow-2xs hover:shadow-md hover:-translate-y-0.5 hover:border-[#123524]/35 transition-all">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#123524] text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-xs">
                  2
                </span>
                <div className="font-bold text-slate-900">Kiểm tra danh sách chi nhánh</div>
              </div>
              <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                Bấm <strong>“Lấy DS từ A25 Hub”</strong> khi có cơ sở mới mở, hoặc <strong>“Xuất CSV”</strong> gửi CSKH rà soát 67 cơ sở.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('branches')}
              className="w-fit text-[11px] font-semibold text-[#123524] hover:underline inline-flex items-center gap-1 group"
            >
              Mở mục 3. Danh sách chi nhánh
              <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
          <div className="bg-white/95 rounded-xl border border-slate-200/80 p-4 flex flex-col justify-between gap-3 shadow-2xs hover:shadow-md hover:-translate-y-0.5 hover:border-[#d4a646]/60 transition-all">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-[#b8861e] text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-xs">
                  3
                </span>
                <div className="font-bold text-slate-900">Lấy đánh giá & Gửi sang Hub</div>
              </div>
              <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                Bấm nút đỏ <strong>“Lấy đánh giá Google mới nhất”</strong> ở góc trên, sau đó sang mục 4 bấm <strong>“Đẩy sang A25 Hub”</strong> (hoặc bật lịch chạy tự động).
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('policy-hub')}
              className="w-fit text-[11px] font-semibold text-[#9a6f14] hover:underline inline-flex items-center gap-1 group"
            >
              Mở mục 4. Gửi A25 Hub & Đối chiếu
              <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>
      </div>

      {/* Live Infrastructure & Policy Gate Status Strip — IT details ONLY visible to SYSTEM_ADMIN */}
      {isAdmin ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* PostgreSQL Card (Admin Only) */}
          <div
            className={`p-4 rounded-2xl border shadow-sm ${
              database.connected ? 'bg-emerald-50/75 border-emerald-200/90' : 'bg-red-50 border-red-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
                <Database className={`w-4 h-4 ${database.connected ? 'text-emerald-600' : 'text-red-600'}`} />
                Cơ sở dữ liệu PostgreSQL (Chỉ hiện với Admin)
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  database.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                }`}
              >
                {database.connected ? 'ĐANG KẾT NỐI' : 'MẤT KẾT NỐI'}
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-600 space-y-1">
              <div>
                Engine: <strong className="font-mono">{database.engine}</strong> ({database.hostPreview || 'localhost'}/
                {database.databaseName || '—'})
              </div>
              <div>
                Lược đồ chuẩn BA: <strong>17 bảng PostgreSQL</strong> (2 tầng lưu trữ + Snapshot + Cảnh báo + Audit bất biến)
              </div>
            </div>
          </div>

          {/* Google Policy Gate Card (Admin Only) */}
          <div className="p-4 rounded-2xl border shadow-sm bg-amber-50/75 border-amber-200/90">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
                {policy.allowLongTermStorage ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-700" />
                )}
                Cổng Chính sách Google (Policy Gate)
              </div>
              <button
                type="button"
                onClick={() => onNavigate('policy-hub')}
                className="text-[11px] font-semibold text-[#8b1e24] hover:underline"
              >
                Cấu hình →
              </button>
            </div>
            <div className="mt-2 text-xs text-slate-700 space-y-1">
              <div className="flex flex-wrap gap-1.5">
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${policy.allowLongTermStorage ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                  Lưu dài hạn: {policy.allowLongTermStorage ? 'BẬT' : `TẮT (TTL ${policy.retentionDays} ngày)`}
                </span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${policy.allowRawPayloadStorage ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                  Raw JSON: {policy.allowRawPayloadStorage ? 'BẬT' : 'TẮT'}
                </span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${policy.allowAiProcessing ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                  AI: {policy.allowAiProcessing ? 'BẬT' : 'TẮT'}
                </span>
              </div>
              <div className="text-[11px] text-slate-500">
                Mã văn bản Google duyệt: <span className="font-mono">{policy.googleWrittenApprovalRef || 'Chưa có (chế độ an toàn mặc định)'}</span>
              </div>
            </div>
          </div>

          {/* 2-End Integration Card (Admin Only) */}
          <div className="p-4 rounded-2xl border shadow-sm bg-white border-slate-200/80">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
                <Activity className="w-4 h-4 text-[#8b1e24]" />
                Trạng thái 2 đầu API & Cron
              </div>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                Google API Thật (OAuth 2.0)
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-600 space-y-1">
              <div>
                Đầu Google OAuth: <strong>{metrics.totalConnections}</strong> tài khoản ({googleConfig.connectedAccountCount} đang giữ token)
              </div>
              <div>
                Đầu A25 Hub: <strong>{hubConfig.enabled ? 'Đang bật' : 'Đang tắt'}</strong> — Tự đẩy sau sync:{' '}
                <strong>{hubConfig.autoPushOnSync ? 'Bật' : 'Tắt'}</strong>
              </div>
              <div>
                Lịch Cron: <strong>{scheduler.enabled ? `Mỗi ${scheduler.intervalMinutes} phút` : 'Đang tạm dừng'}</strong> (Lần gần nhất:{' '}
                {formatDateVn(scheduler.lastRunAt)})
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3 text-xs a25-fade-up a25-stagger-2">
          <div className="flex items-center gap-2.5">
            <span className={`w-2.5 h-2.5 rounded-full ${database.connected ? 'bg-emerald-500 a25-pulse-live' : 'bg-red-500'}`} />
            <span className="font-semibold text-slate-800">
              Trạng thái hệ thống: {database.connected ? 'Đang hoạt động bình thường' : 'Đang bảo trì — vui lòng báo Phòng CNTT'}
            </span>
          </div>
          <div className="text-slate-600">
            Chế độ lấy tự động:{' '}
            <strong>{scheduler.enabled ? `Đang bật (mỗi ${scheduler.intervalMinutes} phút)` : 'Đang tắt (chạy thủ công)'}</strong>
            {' • '}Lần gần nhất: <strong>{formatDateVn(scheduler.lastRunAt)}</strong>
          </div>
        </div>
      )}

      {/* KPI Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate('branches')}
          className="text-left p-3.5 sm:p-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md hover:-translate-y-0.5 hover:border-[#8b1e24]/45 transition-all group a25-fade-up a25-stagger-1 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-slate-500 text-[11px] sm:text-xs font-medium leading-snug">Chi nhánh A25 gắn Hub</span>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-rose-50 text-[#8b1e24] flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform">
              <Building2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
          </div>
          <div className="mt-2.5 sm:mt-3 text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.totalHotels}{' '}
            <span className="block sm:inline text-[11px] sm:text-xs font-normal text-slate-500">
              ({metrics.mappedHubHotels} có Hub ID)
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('google')}
          className="text-left p-3.5 sm:p-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md hover:-translate-y-0.5 hover:border-emerald-500/45 transition-all group a25-fade-up a25-stagger-2 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-slate-500 text-[11px] sm:text-xs font-medium leading-snug">Hồ sơ Maps hoạt động</span>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform">
              <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
          </div>
          <div className="mt-2.5 sm:mt-3 text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.activeLocations}/{metrics.totalLocations}{' '}
            {metrics.authErrorLocations > 0 && (
              <span className="block sm:inline text-[11px] sm:text-xs text-red-600 font-semibold">
                ({metrics.authErrorLocations} lỗi auth)
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ops-logs')}
          className="text-left p-3.5 sm:p-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md hover:-translate-y-0.5 hover:border-blue-500/45 transition-all group a25-fade-up a25-stagger-3 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-slate-500 text-[11px] sm:text-xs font-medium leading-snug">Đánh giá lưu tạm</span>
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform">
              <Database className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
          </div>
          <div className="mt-2.5 sm:mt-3 text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.totalReviews}{' '}
            {isAdmin && (
              <span className="block sm:inline text-[11px] sm:text-xs font-normal text-slate-500">
                / {metrics.totalRawPayloads} raw JSON
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('policy-hub')}
          className="text-left p-3.5 sm:p-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md hover:-translate-y-0.5 hover:border-[#d4a646]/65 transition-all group a25-fade-up a25-stagger-4 cursor-pointer"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-slate-500 text-[11px] sm:text-xs font-medium leading-snug">Lượt gửi A25 Hub</span>
            <span
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform ${
                metrics.failedDeliveries > 0 ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {metrics.failedDeliveries > 0 ? (
                <AlertTriangle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              ) : (
                <Send className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              )}
            </span>
          </div>
          <div className="mt-2.5 sm:mt-3 text-xl sm:text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.totalHubDeliveries}{' '}
            <span
              className={`block sm:inline text-[11px] sm:text-xs font-semibold ${
                metrics.failedDeliveries > 0 ? 'text-red-600' : 'text-emerald-600'
              }`}
            >
              ({metrics.failedDeliveries} lỗi/một phần)
            </span>
          </div>
        </button>
      </div>

      {/* Interactive Operations Dashboard Charts (Real-time data from PostgreSQL/Store) */}
      {dashboard && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 a25-fade-up a25-stagger-4">
          {/* Chart 1: Mapping Readiness Donut + Progress Bars */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <PieChartIcon className="w-4 h-4 text-[#8b1e24]" />
                Tỷ lệ hoàn thiện liên kết chi nhánh
              </div>
              <span className="text-[11px] font-semibold text-slate-500">
                Tổng {dashboard.mappingSummary.totalHotels} cơ sở
              </span>
            </div>

            {mappingPieData.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-3">
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={mappingPieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={44}
                        outerRadius={68}
                        paddingAngle={3}
                        animationDuration={750}
                      >
                        {mappingPieData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(val: number) => [`${val} cơ sở`, 'Số lượng']}
                        contentStyle={{ borderRadius: '12px', fontSize: '11px', borderColor: '#e2e8f0' }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2 text-xs">
                  {mappingPieData.map((item) => (
                    <div key={item.name} className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-slate-700 truncate">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                        <span className="truncate">{item.name}</span>
                      </span>
                      <span className="font-bold text-slate-900 tabular-nums">{item.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="h-40 flex items-center justify-center text-xs text-slate-400">
                Chưa có dữ liệu chi nhánh để vẽ biểu đồ (hãy kéo danh sách từ A25 Hub ở mục 3).
              </div>
            )}

            <div className="space-y-2.5 pt-2 border-t border-slate-100 text-[11px]">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-slate-600 font-medium">Độ phủ gắn mã A25 Hub</span>
                  <span className="font-bold text-blue-700 tabular-nums">{dashboard.mappingSummary.hubCoveragePct}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-500 to-blue-600 transition-all duration-700"
                    style={{ width: `${dashboard.mappingSummary.hubCoveragePct}%` }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-slate-600 font-medium">Độ phủ liên kết hồ sơ Google Maps</span>
                  <span className="font-bold text-emerald-700 tabular-nums">{dashboard.mappingSummary.googleCoveragePct}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-[#123524] transition-all duration-700"
                    style={{ width: `${dashboard.mappingSummary.googleCoveragePct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Chart 2: Regional Breakdown Bar Chart */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 flex flex-col justify-between gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <BarChart3 className="w-4 h-4 text-[#123524]" />
                Phân bổ chi nhánh theo Khu vực (A25 Hub & Google Maps)
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#8b1e24]" /> Tổng cơ sở
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#15803d]" /> Đã gắn Maps
                </span>
              </div>
            </div>

            {regionChartData.length > 0 ? (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={regionChartData} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="region" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{ borderRadius: '12px', fontSize: '11px', borderColor: '#e2e8f0' }}
                    />
                    <Bar dataKey="total" name="Tổng chi nhánh" fill="#8b1e24" radius={[6, 6, 0, 0]} animationDuration={700} />
                    <Bar dataKey="mappedGoogle" name="Đã liên kết Google Maps" fill="#15803d" radius={[6, 6, 0, 0]} animationDuration={850} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-56 flex items-center justify-center text-xs text-slate-400">
                Chưa có chi nhánh nào. Vào mục 3 bấm “Lấy DS từ A25 Hub” để biểu đồ tự động cập nhật.
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-center text-[11px]">
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 py-2 px-2">
                <div className="text-slate-500">Sync thành công</div>
                <div className="font-bold text-emerald-800 text-sm tabular-nums">{dashboard.syncBreakdown.success}</div>
              </div>
              <div className="rounded-xl bg-blue-50/70 border border-blue-100 py-2 px-2">
                <div className="text-slate-500">Hub nhận thành công</div>
                <div className="font-bold text-blue-800 text-sm tabular-nums">{dashboard.hubBreakdown.totalAccepted}</div>
              </div>
              <div className="rounded-xl bg-amber-50/70 border border-amber-100 py-2 px-2">
                <div className="text-slate-500">Nhật ký trong phạm vi</div>
                <div className="font-bold text-amber-900 text-sm tabular-nums">{dashboard.auditScope.visibleCount}</div>
              </div>
            </div>
          </div>

          {/* Role-Scoped Audit Activity Summary Widget */}
          <div className="lg:col-span-12 bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Shield className="w-4 h-4 text-[#8b1e24]" />
                <h2 className="font-bold text-sm text-slate-900">Nhật ký thao tác gần nhất theo quyền của bạn</h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                    dashboard.auditScope.scope === 'ALL'
                      ? 'bg-rose-100 text-[#8b1e24]'
                      : dashboard.auditScope.scope === 'AUDITOR_AND_OPERATOR'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {dashboard.auditScope.scopeLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('ops-logs:audit')}
                className="text-xs text-[#8b1e24] font-semibold hover:underline cursor-pointer"
              >
                Xem đầy đủ nhật ký ({dashboard.auditScope.visibleCount}) →
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {dashboard.auditScope.recentLogs.length === 0 ? (
                <div className="p-4 text-slate-400">Chưa có nhật ký thao tác nào trong phạm vi quyền của bạn.</div>
              ) : (
                dashboard.auditScope.recentLogs.map((log) => (
                  <div key={log.id} className="px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-rose-50/25 transition-colors">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">{formatDateVn(log.createdAt)}</span>
                      <span className="font-semibold text-slate-800 truncate max-w-[180px] sm:max-w-none">{log.actorName}</span>
                      <span className="font-mono text-[10px] sm:text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 break-all">
                        {log.action}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 hidden md:inline">
                        {log.entityType}:{log.entityId}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        log.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Active Operational Alerts Banner */}
      {data.recentAlerts && data.recentAlerts.filter((a) => a.status === 'OPEN').length > 0 && (
        <div className="bg-red-50/90 border border-red-200 rounded-2xl p-4 space-y-2.5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="font-bold text-xs text-red-900 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-red-600" />
              Cảnh báo vận hành cần PCNTT xử lý ({metrics.openAlertsCount} cảnh báo đang mở)
            </div>
            <button
              type="button"
              onClick={() => onNavigate('policy-hub')}
              className="text-[11px] font-semibold text-red-800 hover:underline"
            >
              Cấu hình Webhook cảnh báo →
            </button>
          </div>
          <div className="space-y-1.5">
            {data.recentAlerts
              .filter((a) => a.status === 'OPEN')
              .slice(0, 4)
              .map((a) => (
                <div
                  key={a.id}
                  className="bg-white border border-red-100 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs shadow-2xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-red-900">
                      [{a.category}] {a.title}
                    </div>
                    <div className="text-[11px] text-slate-600 truncate">{a.message}</div>
                  </div>
                  {canOperate && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleAckAlert(a.id)}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-red-700 text-white text-[11px] font-semibold hover:bg-red-800 transition"
                    >
                      Đã xử lý
                    </button>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Recent Sync Jobs & Recent Hub Deliveries */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] flex items-center justify-between">
            <h2 className="font-bold text-sm text-slate-800">Lượt đồng bộ Google gần nhất</h2>
            <button
              type="button"
              onClick={() => onNavigate('ops-logs')}
              className="text-xs text-[#8b1e24] font-semibold hover:underline"
            >
              Xem tất cả →
            </button>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {data.recentSyncJobs.length === 0 ? (
              <div className="p-5 text-slate-400">Chưa có lượt đồng bộ nào.</div>
            ) : (
              data.recentSyncJobs.map((job) => (
                <div key={job.id} className="px-5 py-3 flex items-center justify-between gap-2 hover:bg-rose-50/25 transition-colors">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 truncate">
                      {job.apiMethod} • {job.triggerType}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatDateVn(job.startedAt)} — Kéo: {job.fetchedCount} (Mới: {job.insertedCount}, Sửa: {job.updatedCount})
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      job.status === 'SUCCESS'
                        ? 'bg-emerald-100 text-emerald-800'
                        : job.status === 'PARTIAL_ERROR'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {job.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] flex items-center justify-between">
            <h2 className="font-bold text-sm text-slate-800">Đối soát đẩy A25 Hub gần nhất</h2>
            <button
              type="button"
              onClick={() => onNavigate('policy-hub')}
              className="text-xs text-[#8b1e24] font-semibold hover:underline"
            >
              Chi tiết & Retry →
            </button>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {data.recentDeliveries.length === 0 ? (
              <div className="p-5 text-slate-400">Chưa có lượt đẩy nào sang A25 Hub.</div>
            ) : (
              data.recentDeliveries.map((d) => (
                <div key={d.id} className="px-5 py-3 flex items-center justify-between gap-2 hover:bg-rose-50/25 transition-colors">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 truncate">
                      {d.eventType} {d.retryCount > 0 ? `(Retry #${d.retryCount})` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatDateVn(d.sentAt)} — Gửi: {d.sentCount} | Nhận: {d.acceptedCount ?? 0} | Lỗi: {d.failedCount}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      d.status === 'SUCCESS'
                        ? 'bg-emerald-100 text-emerald-800'
                        : d.status === 'PARTIAL'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {d.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
