import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  CheckCircle2,
  CloudDownload,
  Copy,
  Download,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedCsv, formatDateVn } from '../api';
import { notify } from '../components/ToastContainer';
import { PaginationBar } from '../components/PaginationBar';
import type {
  AlertConfig,
  GooglePolicyConfig,
  HubDeliveryLog,
  OperationalAlert,
  PubSubConfig,
  RoleCode,
} from '../../server/types';

interface PolicyStats {
  storedReviews: number;
  storedRawPayloads: number;
  storedAiAnalyses: number;
  expiredReviewsPendingPurge: number;
  expiredRawPayloadsPendingPurge: number;
}

interface HubPublicConfig {
  enabled: boolean;
  hubBaseUrl: string;
  hubBranchesUrl: string;
  webhookUrl: string;
  authType: 'BEARER' | 'API_KEY_HEADER' | 'NONE';
  apiKeyHeaderName: string;
  hasSecret: boolean;
  autoPushOnSync: boolean;
}

interface Props {
  userRoles: RoleCode[];
}

export const PolicyAndHubPage: React.FC<Props> = ({ userRoles }) => {
  const [policy, setPolicy] = useState<GooglePolicyConfig | null>(null);
  const [policyStats, setPolicyStats] = useState<PolicyStats | null>(null);
  const [hubConfig, setHubConfig] = useState<HubPublicConfig | null>(null);
  const [deliveries, setDeliveries] = useState<HubDeliveryLog[]>([]);
  const [sampleContract, setSampleContract] = useState<unknown>(null);
  const [alertConfig, setAlertConfig] = useState<AlertConfig | null>(null);
  const [alertsList, setAlertsList] = useState<OperationalAlert[]>([]);
  const [pubsubConfig, setPubsubConfig] = useState<PubSubConfig | null>(null);
  const [f06Metrics, setF06Metrics] = useState<{
    formulaNote: string;
    totalReviews: number;
    averageRating: number | null;
    ratingOnlyCount: number;
    ratingOnlyRatioPct: number;
    starDistribution: Record<number, number>;
    snapshots: Array<{ id: string; snapshotDate: string; totalReviewCount: number; averageRating: number | null }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [delivPage, setDelivPage] = useState(1);
  const [delivPageSize, setDelivPageSize] = useState(10);

  // Alerting form
  const [aForm, setAForm] = useState({
    enabled: false,
    webhookUrl: '',
    webhookSecret: '',
    notifyOnSyncFailure: true,
    notifyOnAuthOrQuota: true,
    notifyOnHubFailure: true,
  });

  // PubSub form
  const [psForm, setPsForm] = useState({
    enabled: false,
    topicName: '',
    verificationToken: '',
    autoPushHubOnEvent: false,
  });

  // Policy form state
  const [pForm, setPForm] = useState({
    allowRawPayloadStorage: false,
    allowLongTermStorage: false,
    retentionDays: 30,
    allowRevisionHistory: false,
    allowAiProcessing: false,
    allowHistoricalMetrics: false,
    googleWrittenApprovalRef: '',
  });

  // Hub form state
  const [hForm, setHForm] = useState({
    enabled: false,
    hubBaseUrl: 'https://hub.a25hotels.vn',
    hubBranchesUrl: 'https://api-hub.a25hotels.vn/api/branches',
    webhookUrl: '',
    authType: 'BEARER' as 'BEARER' | 'API_KEY_HEADER' | 'NONE',
    apiKeyHeaderName: 'X-A25-Hub-Key',
    secretToken: '',
    autoPushOnSync: false,
  });

  const isAdmin = userRoles.includes('SYSTEM_ADMIN');
  const canOperate = isAdmin || userRoles.includes('CONNECTOR_OPERATOR');

  const loadAll = async (silent = false) => {
    setLoading(true);
    try {
      const [pRes, hRes, aRes, psRes] = await Promise.all([
        apiFetch<{ policy: GooglePolicyConfig; stats: PolicyStats }>('/api/policy'),
        apiFetch<{ config: HubPublicConfig; deliveryLogs: HubDeliveryLog[]; sampleContract: unknown }>('/api/hub/config'),
        apiFetch<{ config: AlertConfig; alerts: OperationalAlert[] }>('/api/alerts'),
        apiFetch<{ config: PubSubConfig }>('/api/google-pubsub/config'),
      ]);
      setPolicy(pRes.policy);
      setPolicyStats(pRes.stats);
      setPForm({
        allowRawPayloadStorage: pRes.policy.allowRawPayloadStorage,
        allowLongTermStorage: pRes.policy.allowLongTermStorage,
        retentionDays: pRes.policy.retentionDays,
        allowRevisionHistory: pRes.policy.allowRevisionHistory,
        allowAiProcessing: pRes.policy.allowAiProcessing,
        allowHistoricalMetrics: pRes.policy.allowHistoricalMetrics,
        googleWrittenApprovalRef: pRes.policy.googleWrittenApprovalRef ?? '',
      });

      setHubConfig(hRes.config);
      setDeliveries(hRes.deliveryLogs);
      setSampleContract(hRes.sampleContract);
      setHForm({
        enabled: hRes.config.enabled,
        hubBaseUrl: hRes.config.hubBaseUrl,
        hubBranchesUrl: hRes.config.hubBranchesUrl,
        webhookUrl: hRes.config.webhookUrl,
        authType: hRes.config.authType,
        apiKeyHeaderName: hRes.config.apiKeyHeaderName,
        secretToken: '',
        autoPushOnSync: hRes.config.autoPushOnSync,
      });

      setAlertConfig(aRes.config);
      setAlertsList(aRes.alerts);
      setAForm({
        enabled: aRes.config.enabled,
        webhookUrl: aRes.config.webhookUrl,
        webhookSecret: '',
        notifyOnSyncFailure: aRes.config.notifyOnSyncFailure,
        notifyOnAuthOrQuota: aRes.config.notifyOnAuthOrQuota,
        notifyOnHubFailure: aRes.config.notifyOnHubFailure,
      });

      setPubsubConfig(psRes.config);
      setPsForm({
        enabled: psRes.config.enabled,
        topicName: psRes.config.topicName,
        verificationToken: '',
        autoPushHubOnEvent: psRes.config.autoPushHubOnEvent,
      });

      if (pRes.policy.allowHistoricalMetrics) {
        try {
          const m = await apiFetch<typeof f06Metrics>('/api/metrics/summary');
          setF06Metrics(m);
        } catch {
          setF06Metrics(null);
        }
      } else {
        setF06Metrics(null);
      }

      if (!silent) {
        notify.info('Đã làm mới Chính sách Google & cấu hình A25 Hub');
      }
    } catch (err) {
      notify.error('Không tải được cấu hình Chính sách & A25 Hub', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll(true);
  }, []);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save-policy');
    try {
      await apiFetch('/api/policy', {
        method: 'PATCH',
        body: JSON.stringify({
          ...pForm,
          googleWrittenApprovalRef: pForm.googleWrittenApprovalRef.trim() || null,
        }),
      });
      notify.success('Cập nhật Cổng Chính sách Google thành công', 'Các cờ tuân thủ & TTL đã được lưu xuống PostgreSQL.');
      await loadAll(true);
    } catch (err) {
      notify.error('Cập nhật Chính sách Google thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleRunPurge = async () => {
    setBusy('purge');
    try {
      const res = await apiFetch<{ purgedReviews: number; purgedRawPayloads: number; skippedLongTerm: boolean }>(
        '/api/policy/run-purge',
        { method: 'POST' }
      );
      notify.success(
        'Đã chạy dọn dẹp TTL tự động',
        res.skippedLongTerm
          ? 'Đang bật chế độ lưu trữ dài hạn nên không xóa dữ liệu theo TTL.'
          : `Xóa ${res.purgedReviews} đánh giá hết hạn và ${res.purgedRawPayloads} raw JSON.`
      );
      await loadAll(true);
    } catch (err) {
      notify.error('Chạy dọn dẹp TTL thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleClearCache = async () => {
    if (!window.confirm('Xóa toàn bộ bộ đệm đánh giá & raw JSON hiện có trong PostgreSQL? (Giữ nguyên chi nhánh và cấu hình)')) {
      return;
    }
    setBusy('clear-cache');
    try {
      const res = await apiFetch<{ clearedReviews: number; clearedRawPayloads: number }>(
        '/api/system/clear-reviews',
        { method: 'POST' }
      );
      notify.warning(
        'Đã xóa bộ đệm đánh giá',
        `Đã xóa ${res.clearedReviews} đánh giá và ${res.clearedRawPayloads} raw JSON payload.`
      );
      await loadAll(true);
    } catch (err) {
      notify.error('Xóa bộ đệm thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSaveHub = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save-hub');
    try {
      await apiFetch('/api/hub/config', {
        method: 'POST',
        body: JSON.stringify({
          enabled: hForm.enabled,
          hubBaseUrl: hForm.hubBaseUrl.trim(),
          hubBranchesUrl: hForm.hubBranchesUrl.trim(),
          webhookUrl: hForm.webhookUrl.trim(),
          authType: hForm.authType,
          apiKeyHeaderName: hForm.apiKeyHeaderName.trim(),
          secretToken: hForm.secretToken.trim() ? hForm.secretToken.trim() : undefined,
          autoPushOnSync: hForm.autoPushOnSync,
        }),
      });
      notify.success('Lưu cấu hình A25 Hub thành công', 'Token/Secret được mã hóa AES-256-GCM trong PostgreSQL.');
      await loadAll(true);
    } catch (err) {
      notify.error('Lưu cấu hình A25 Hub thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handlePingHub = async () => {
    setBusy('ping-hub');
    try {
      const res = await apiFetch<{ delivery: HubDeliveryLog }>('/api/hub/test', { method: 'POST' });
      if (res.delivery.status === 'SUCCESS') {
        notify.success('Ping A25 Hub thành công', `HTTP ${res.delivery.httpStatus} — Endpoint sẵn sàng nhận dữ liệu.`);
      } else {
        notify.error('Ping A25 Hub thất bại', res.delivery.errorMessage || `HTTP ${res.delivery.httpStatus}`);
      }
      await loadAll(true);
    } catch (err) {
      notify.error('Ping A25 Hub thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSyncHubBranches = async () => {
    setBusy('sync-branches');
    try {
      const res = await apiFetch<{
        result: { created: number; updated: number; skippedFallback: number; totalIncoming: number };
      }>('/api/hub/sync-branches', { method: 'POST', body: JSON.stringify({}) });
      notify.success(
        'Đồng bộ chi nhánh từ A25 Hub thành công',
        `Xử lý ${res.result.totalIncoming} — Tạo mới: ${res.result.created}, Cập nhật: ${res.result.updated}, Bỏ qua: ${res.result.skippedFallback}.`
      );
      await loadAll(true);
    } catch (err) {
      notify.error('Đồng bộ chi nhánh từ Hub thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handlePushReviews = async () => {
    setBusy('push-reviews');
    try {
      const res = await apiFetch<{ delivery: HubDeliveryLog }>('/api/hub/push-reviews', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const d = res.delivery;
      if (d.status === 'SUCCESS') {
        notify.success('Đẩy đánh giá sang A25 Hub thành công', `Gửi ${d.sentCount} — Hub nhận ${d.acceptedCount}.`);
      } else if (d.status === 'PARTIAL') {
        notify.warning(
          'Đẩy sang Hub thành công một phần (PARTIAL)',
          `Gửi ${d.sentCount} — Nhận ${d.acceptedCount} — Lỗi ${d.failedCount}. Có thể bấm Thử lại bên dưới.`
        );
      } else {
        notify.error('Đẩy sang A25 Hub thất bại', d.errorMessage || `HTTP ${d.httpStatus}`);
      }
      await loadAll(true);
    } catch (err) {
      notify.error('Đẩy dữ liệu sang Hub thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleRetryDelivery = async (delivery: HubDeliveryLog) => {
    setBusy(`retry-${delivery.id}`);
    try {
      const res = await apiFetch<{ delivery: HubDeliveryLog }>(
        `/api/hub/deliveries/${encodeURIComponent(delivery.id)}/retry`,
        { method: 'POST' }
      );
      const d = res.delivery;
      if (d.status === 'SUCCESS') {
        notify.success(`Gửi lại lượt #${d.retryCount} thành công`, `Hub đã nhận đủ ${d.acceptedCount}/${d.sentCount} bản ghi.`);
      } else {
        notify.warning(`Gửi lại lượt #${d.retryCount}: ${d.status}`, d.errorMessage || `Còn ${d.failedCount} bản ghi lỗi.`);
      }
      await loadAll(true);
    } catch (err) {
      notify.error('Thử gửi lại thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleCopyContract = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(sampleContract, null, 2));
      notify.success('Đã sao chép JSON Contract 1.2-a25hub-connector', 'Gửi trực tiếp mẫu này cho đội A25 Hub.');
    } catch {
      notify.error('Không sao chép được vào clipboard');
    }
  };

  const handleExportPa3Csv = async () => {
    try {
      await downloadAuthenticatedCsv(
        '/api/hub/export-pa3-csv',
        'a25-hub-pa3-reviews-export.csv',
        'Xuất file chuyển tiếp PA3 (CSV) thành công'
      );
    } catch {
      // toast already handled
    }
  };

  const handleSaveAlertConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save-alert');
    try {
      await apiFetch('/api/alerts/config', {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: aForm.enabled,
          webhookUrl: aForm.webhookUrl,
          webhookSecret: aForm.webhookSecret.trim() || undefined,
          notifyOnSyncFailure: aForm.notifyOnSyncFailure,
          notifyOnAuthOrQuota: aForm.notifyOnAuthOrQuota,
          notifyOnHubFailure: aForm.notifyOnHubFailure,
        }),
      });
      notify.success('Lưu cấu hình Cảnh báo vận hành thành công');
      await loadAll(true);
    } catch (err) {
      notify.error('Lưu cấu hình cảnh báo thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSendTestAlert = async () => {
    setBusy('test-alert');
    try {
      const res = await apiFetch<{ alert: OperationalAlert }>('/api/alerts/test', { method: 'POST' });
      notify.success(
        'Đã phát cảnh báo thử nghiệm',
        res.alert.webhookDispatched
          ? 'Webhook đã nhận tín hiệu HTTP 2xx thành công.'
          : 'Đã ghi cảnh báo vào bảng operational_alerts (Webhook chưa bật hoặc chưa cấu hình URL).'
      );
      await loadAll(true);
    } catch (err) {
      notify.error('Gửi cảnh báo thử nghiệm thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleSavePubSubConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save-pubsub');
    try {
      await apiFetch('/api/google-pubsub/config', {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: psForm.enabled,
          topicName: psForm.topicName,
          verificationToken: psForm.verificationToken.trim() || undefined,
          autoPushHubOnEvent: psForm.autoPushHubOnEvent,
        }),
      });
      notify.success('Lưu cấu hình Google Cloud Pub/Sub thành công');
      await loadAll(true);
    } catch (err) {
      notify.error('Lưu cấu hình Pub/Sub thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (loading && !policy) {
    return <div className="p-6 text-sm text-slate-500">Đang tải Chính sách Google & A25 Hub...</div>;
  }

  const totalDelivPages = Math.max(1, Math.ceil(deliveries.length / delivPageSize));
  const safeDelivPage = Math.min(delivPage, totalDelivPages);
  const paginatedDeliveries = deliveries.slice((safeDelivPage - 1) * delivPageSize, safeDelivPage * delivPageSize);

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Gửi dữ liệu sang A25 Hub & Quy định của Google</h1>
          <p className="text-xs text-slate-500 mt-1">
            Đẩy đánh giá mới sang A25 Hotel Hub, theo dõi bảng đối chiếu Gửi/Nhận (bấm Thử lại nếu lỗi) và kiểm soát quy định lưu trữ Google
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadAll(false)}
          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 hover:border-slate-300 shadow-2xs transition inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Làm mới
        </button>
      </div>

      {isAdmin ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {/* LEFT: GOOGLE POLICY GATE (ADMIN ONLY) */}
          <form onSubmit={handleSavePolicy} className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
              {pForm.allowLongTermStorage ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-600" />
              )}
              Cổng Chính sách Google (Mặc định TẮT toàn bộ)
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              Cache: {policyStats?.storedReviews ?? 0} reviews / {policyStats?.storedRawPayloads ?? 0} raw
            </span>
          </div>

          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
            Theo <strong>BA Mục 4.4 & 6.3</strong>: Không bật lưu trữ dài hạn, lưu nguyên văn Raw JSON, lịch sử chỉnh sửa hoặc xử lý AI trên dữ liệu Google trước khi Google xác nhận chính thức bằng văn bản. Bộ đệm tạm tối đa <strong>30 ngày</strong> phải chạy tự động xóa TTL.
          </div>

          <div className="space-y-2.5 text-xs">
            {[
              {
                key: 'allowLongTermStorage',
                label: 'Cho phép lưu trữ dài hạn quá 30 ngày (Bắt buộc có mã văn bản Google duyệt)',
              },
              {
                key: 'allowRawPayloadStorage',
                label: 'Cho phép lưu tầng 1 nguyên văn Raw JSON (raw_review_payloads)',
              },
              {
                key: 'allowRevisionHistory',
                label: 'Cho phép lưu lịch sử phiên bản chỉnh sửa của khách (review_revisions)',
              },
              {
                key: 'allowAiProcessing',
                label: 'Cho phép chạy AI phân tích / tóm tắt nội dung đánh giá (review_analysis)',
              },
              {
                key: 'allowHistoricalMetrics',
                label: 'Cho phép tổng hợp chỉ số lịch sử dài hạn (historical metrics)',
              },
            ].map((item) => (
              <label key={item.key} className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={Boolean(pForm[item.key as keyof typeof pForm])}
                  onChange={(e) => setPForm({ ...pForm, [item.key]: e.target.checked })}
                  className="mt-0.5"
                />
                <span className="text-slate-800 font-medium">{item.label}</span>
              </label>
            ))}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Thời hạn bộ đệm tạm TTL (1–30 ngày khi tắt lưu dài hạn)
                </label>
                <input
                  type="number"
                  min={1}
                  max={pForm.allowLongTermStorage ? 3650 : 30}
                  disabled={!isAdmin}
                  value={pForm.retentionDays}
                  onChange={(e) => setPForm({ ...pForm, retentionDays: Number(e.target.value) })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Mã văn bản xác nhận của Google (Approval Ref)
                </label>
                <input
                  disabled={!isAdmin}
                  value={pForm.googleWrittenApprovalRef}
                  onChange={(e) => setPForm({ ...pForm, googleWrittenApprovalRef: e.target.value })}
                  placeholder="VD: GBP-CASE-2026-XXXXX"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
            <div className="flex flex-wrap gap-2">
              {canOperate && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleRunPurge}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Dọn TTL ngay ({policyStats?.expiredReviewsPendingPurge ?? 0} hết hạn)
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleClearCache}
                  className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100"
                >
                  Xóa sạch bộ đệm
                </button>
              )}
            </div>
            {isAdmin && (
              <button
                type="submit"
                disabled={busy !== null}
                className="px-4 py-2 rounded-lg bg-[#8b1e24] text-white text-xs font-semibold hover:bg-[#6c1419] inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" /> Lưu Chính sách
              </button>
            )}
          </div>
        </form>

        {/* RIGHT: A25 HUB 2-WAY CONFIG */}
        <form onSubmit={handleSaveHub} className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
              <Send className="w-4 h-4 text-[#8b1e24]" />
              Cấu hình đầu API A25 Hub (Xác thực độc lập)
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                hubConfig?.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
              }`}
            >
              {hubConfig?.enabled ? 'ĐANG BẬT' : 'ĐANG TẮT'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
              <input
                type="checkbox"
                disabled={!canOperate}
                checked={hForm.enabled}
                onChange={(e) => setHForm({ ...hForm, enabled: e.target.checked })}
              />
              <span className="font-semibold text-slate-800">Kích hoạt đầu đẩy A25 Hub</span>
            </label>
            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
              <input
                type="checkbox"
                disabled={!canOperate}
                checked={hForm.autoPushOnSync}
                onChange={(e) => setHForm({ ...hForm, autoPushOnSync: e.target.checked })}
              />
              <span className="font-semibold text-slate-800">Tự động đẩy ngay sau mỗi lần Sync</span>
            </label>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Endpoint kéo danh mục chi nhánh (GET /api/branches)
              </label>
              <input
                disabled={!canOperate}
                value={hForm.hubBranchesUrl}
                onChange={(e) => setHForm({ ...hForm, hubBranchesUrl: e.target.value })}
                placeholder="https://api-hub.a25hotels.vn/api/branches"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Endpoint nhận đánh giá từ Connector (POST Webhook / Ingest API)
              </label>
              <input
                disabled={!canOperate}
                value={hForm.webhookUrl}
                onChange={(e) => setHForm({ ...hForm, webhookUrl: e.target.value })}
                placeholder="https://api-hub.a25hotels.vn/api/integrations/google-reviews/ingest"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Cơ chế xác thực đầu Hub</label>
              <select
                disabled={!canOperate}
                value={hForm.authType}
                onChange={(e) => setHForm({ ...hForm, authType: e.target.value as 'BEARER' | 'API_KEY_HEADER' | 'NONE' })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              >
                <option value="BEARER">Authorization: Bearer &lt;token&gt; + HMAC-SHA256</option>
                <option value="API_KEY_HEADER">Custom API Key Header + HMAC-SHA256</option>
                <option value="NONE">Không gửi Authorization header (chỉ HMAC)</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Bearer Token / API Key{' '}
                {hubConfig?.hasSecret && <span className="text-emerald-700 font-normal">(Đã lưu mã hóa)</span>}
              </label>
              <input
                type="password"
                disabled={!canOperate}
                value={hForm.secretToken}
                onChange={(e) => setHForm({ ...hForm, secretToken: e.target.value })}
                placeholder={hubConfig?.hasSecret ? 'Để trống nếu giữ nguyên token' : 'Nhập token kỹ thuật Hub...'}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
            <div className="flex flex-wrap gap-1.5">
              {canOperate && (
                <>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handlePingHub}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <Zap className="w-3.5 h-3.5 text-amber-600" /> Test Ping
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleSyncHubBranches}
                    className="px-2.5 py-1.5 rounded-lg border border-blue-300 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100 inline-flex items-center gap-1"
                  >
                    <CloudDownload className="w-3.5 h-3.5" /> Kéo chi nhánh Hub
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handlePushReviews}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 inline-flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" /> Đẩy đánh giá sang Hub
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleExportPa3Csv}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1"
                    title="Phương án chuyển tiếp PA3 (BA Mục 7): Xuất file CSV chuẩn nhập Hub"
                  >
                    <Download className="w-3.5 h-3.5" /> Xuất PA3 (CSV)
                  </button>
                </>
              )}
            </div>
            {canOperate && (
              <button
                type="submit"
                disabled={busy !== null}
                className="px-4 py-2 rounded-lg bg-[#8b1e24] text-white text-xs font-semibold hover:bg-[#6c1419] inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" /> Lưu cấu hình Hub
              </button>
            )}
          </div>
        </form>
        </div>
      ) : (
        /* SIMPLE OPERATOR/AUDITOR ACTION CARD (NO SQL/API/SECRET JARGON) */
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Send className="w-4 h-4 text-[#8b1e24]" />
              Thao tác đồng bộ với A25 Hotel Hub
            </div>
            <p className="text-xs text-slate-500">
              Trạng thái kết nối A25 Hub: <strong>{hubConfig?.enabled ? 'Đang bật' : 'Đang tạm tắt (liên hệ Phòng CNTT)'}</strong> — Hiện có{' '}
              <strong>{policyStats?.storedReviews ?? 0}</strong> đánh giá sẵn sàng gửi sang Hub.
            </p>
          </div>
          {canOperate && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleSyncHubBranches}
                className="px-3.5 py-2 rounded-lg border border-blue-300 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100 inline-flex items-center gap-1.5"
              >
                <CloudDownload className="w-3.5 h-3.5" /> Kéo DS chi nhánh từ Hub
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={handlePushReviews}
                className="px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 inline-flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" /> Đẩy đánh giá sang A25 Hub
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleExportPa3Csv}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Xuất file dự phòng (CSV)
              </button>
            </div>
          )}
        </div>
      )}

      {/* PERSISTED HUB DELIVERY RECONCILIATION TABLE */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] flex items-center justify-between">
          <div>
            <h2 className="font-bold text-sm text-slate-900">
              {isAdmin
                ? 'Nhật ký đối soát & gửi lại A25 Hub (hub_delivery_logs — lưu bền vững PostgreSQL)'
                : 'Lịch sử gửi đánh giá sang A25 Hotel Hub'}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Theo dõi chính xác số lượng Gửi / Hub xác nhận / Lỗi và bấm Thử lại nếu có lượt bị lỗi.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-xs text-left">
            <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">Thời gian</th>
                <th className="px-4 py-3 font-semibold">Sự kiện / Đích</th>
                <th className="px-4 py-3 font-semibold">Đối soát (Gửi / Nhận / Lỗi)</th>
                <th className="px-4 py-3 font-semibold">HTTP / Retry</th>
                <th className="px-4 py-3 font-semibold">Trạng thái</th>
                <th className="px-4 py-3 font-semibold text-right">Hành động</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {deliveries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                    Chưa có lượt đẩy dữ liệu nào sang A25 Hub.
                  </td>
                </tr>
              ) : (
                paginatedDeliveries.map((d) => (
                  <tr key={d.id} className="hover:bg-rose-50/25 transition-colors">
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{formatDateVn(d.sentAt)}</td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-800">{d.eventType}</div>
                      <div className="font-mono text-[10px] text-slate-500 truncate max-w-xs">{d.targetUrl}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <span className="text-slate-700">{d.sentCount}</span> /{' '}
                      <span className="text-emerald-700 font-bold">{d.acceptedCount ?? 0}</span> /{' '}
                      <span className={d.failedCount > 0 ? 'text-red-600 font-bold' : 'text-slate-400'}>
                        {d.failedCount}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">
                      HTTP {d.httpStatus ?? 'ERR'} • Retry {d.retryCount}/5
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          d.status === 'SUCCESS'
                            ? 'bg-emerald-100 text-emerald-800'
                            : d.status === 'PARTIAL'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {d.status === 'SUCCESS' && <CheckCircle2 className="w-3 h-3" />}
                        {d.status}
                      </span>
                      {d.errorMessage && <div className="text-[10px] text-red-600 mt-0.5 max-w-xs truncate">{d.errorMessage}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {canOperate && d.status !== 'SUCCESS' && d.retryCount < 5 && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => handleRetryDelivery(d)}
                          className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> Thử lại
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          totalItems={deliveries.length}
          currentPage={safeDelivPage}
          pageSize={delivPageSize}
          onPageChange={setDelivPage}
          onPageSizeChange={setDelivPageSize}
          pageSizeOptions={[10, 20, 50]}
          itemLabel="lượt gửi Hub"
        />
      </div>

      {/* F06 PROGRAMMATIC METRICS (Hidden for non-admins while locked) */}
      {(isAdmin || policy?.allowHistoricalMetrics) && (
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#8b1e24]" />
            Thống kê chương trình chuẩn F06 & Snapshot chỉ số theo kỳ (BA Mục 3.3, 5.2, 6.4)
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              policy?.allowHistoricalMetrics ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}
          >
            {policy?.allowHistoricalMetrics ? 'ĐANG MỞ (GOOGLE ĐÃ DUYỆT)' : 'ĐANG KHÓA THEO POLICY GATE'}
          </span>
        </div>
        {!policy?.allowHistoricalMetrics ? (
          <div className="text-xs text-slate-500">
            API <code className="font-mono">GET /api/metrics/summary</code> và bảng{' '}
            <code className="font-mono">location_metrics_snapshots</code> đang tự động khóa (HTTP 403) cho tới khi bật cờ{' '}
            <strong>allowHistoricalMetrics</strong> sau khi Google xác nhận bằng văn bản.
          </div>
        ) : f06Metrics ? (
          <div className="space-y-3 text-xs">
            <div className="text-[11px] text-slate-500">{f06Metrics.formulaNote}</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Tổng đánh giá</div>
                <div className="text-lg font-bold text-slate-900">{f06Metrics.totalReviews}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Điểm trung bình chuẩn</div>
                <div className="text-lg font-bold text-slate-900">{f06Metrics.averageRating ?? '—'} ★</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Chỉ chấm sao (không chữ)</div>
                <div className="text-lg font-bold text-slate-900">
                  {f06Metrics.ratingOnlyCount} ({f06Metrics.ratingOnlyRatioPct}%)
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-500">Bản ghi Snapshot theo kỳ</div>
                <div className="text-lg font-bold text-slate-900">{f06Metrics.snapshots.length}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 font-mono text-[11px]">
              {[5, 4, 3, 2, 1].map((star) => (
                <span key={star} className="px-2.5 py-1 rounded bg-slate-100 text-slate-800">
                  {star}★: <strong>{f06Metrics.starDistribution[star] ?? 0}</strong>
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      )}

      {/* COLLAPSIBLE TECHNICAL SETTINGS FOR IT ONLY (Alert Webhook + Pub/Sub + JSON Contract) */}
      {isAdmin && (
      <details className="bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden">
        <summary className="px-5 py-3.5 cursor-pointer font-bold text-xs text-slate-800 bg-gradient-to-r from-slate-50 to-[#fcfaf5] hover:bg-slate-100/70 transition flex items-center justify-between">
          <span>Cài đặt kỹ thuật nâng cao (Dành riêng cho Phòng CNTT: Webhook cảnh báo, Google Pub/Sub & Mẫu JSON gửi đội Hub)</span>
          <span className="text-[11px] font-normal text-slate-500">Bấm để mở rộng</span>
        </summary>
        <div className="p-5 space-y-5 border-t border-slate-200">
      {/* OPERATIONAL ALERTING & GOOGLE CLOUD PUB/SUB */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <form onSubmit={handleSaveAlertConfig} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Bell className="w-4 h-4 text-red-600" />
              Cảnh báo vận hành chủ động (BA Mục 2.1 #7)
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              {alertsList.filter((a) => a.status === 'OPEN').length} đang mở
            </span>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={aForm.enabled}
              onChange={(e) => setAForm({ ...aForm, enabled: e.target.checked })}
            />
            <span className="font-semibold text-slate-800">Bật đẩy Webhook cảnh báo (Slack / Telegram / Teams / Custom)</span>
          </label>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Alert Webhook URL</label>
            <input
              disabled={!isAdmin}
              value={aForm.webhookUrl}
              onChange={(e) => setAForm({ ...aForm, webhookUrl: e.target.value })}
              placeholder="https://hooks.slack.com/services/... hoặc Webhook nội bộ PCNTT"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Webhook Signing Secret (HMAC-SHA256){' '}
              {alertConfig?.hasWebhookSecret && <span className="text-emerald-700 font-normal">(Đã lưu mã hóa)</span>}
            </label>
            <input
              type="password"
              disabled={!isAdmin}
              value={aForm.webhookSecret}
              onChange={(e) => setAForm({ ...aForm, webhookSecret: e.target.value })}
              placeholder="Để trống nếu giữ nguyên"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
            />
          </div>
          <div className="flex flex-wrap gap-3 pt-1">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={aForm.notifyOnAuthOrQuota}
                onChange={(e) => setAForm({ ...aForm, notifyOnAuthOrQuota: e.target.checked })}
              />
              Lỗi OAuth / Quota 0 QPM
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={aForm.notifyOnSyncFailure}
                onChange={(e) => setAForm({ ...aForm, notifyOnSyncFailure: e.target.checked })}
              />
              Lỗi Sync Google
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={aForm.notifyOnHubFailure}
                onChange={(e) => setAForm({ ...aForm, notifyOnHubFailure: e.target.checked })}
              />
              Lỗi đẩy A25 Hub
            </label>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-100">
            {canOperate && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleSendTestAlert}
                className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 font-semibold hover:bg-red-100"
              >
                Gửi Alert thử
              </button>
            )}
            {isAdmin && (
              <button
                type="submit"
                disabled={busy !== null}
                className="px-4 py-1.5 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419]"
              >
                Lưu Cảnh báo
              </button>
            )}
          </div>
        </form>

        <form onSubmit={handleSavePubSubConfig} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Radio className="w-4 h-4 text-blue-600" />
              Google Cloud Pub/Sub Real-Time (BA Mục 6.1 [4])
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              Đã nhận: {pubsubConfig?.totalEventsReceived ?? 0} sự kiện
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 break-all">
            Endpoint: POST /api/google-pubsub/webhook (Header: X-Goog-PubSub-Token)
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={psForm.enabled}
              onChange={(e) => setPsForm({ ...psForm, enabled: e.target.checked })}
            />
            <span className="font-semibold text-slate-800">Bật tiếp nhận thông báo real-time từ Google Notifications API</span>
          </label>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Google Cloud Pub/Sub Topic Name</label>
            <input
              disabled={!isAdmin}
              value={psForm.topicName}
              onChange={(e) => setPsForm({ ...psForm, topicName: e.target.value })}
              placeholder="projects/a25-gbp-prod/topics/gbp-reviews-events"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Verification Token{' '}
              {pubsubConfig?.hasVerificationToken && <span className="text-emerald-700 font-normal">(Đã lưu mã hóa)</span>}
            </label>
            <input
              type="password"
              disabled={!isAdmin}
              value={psForm.verificationToken}
              onChange={(e) => setPsForm({ ...psForm, verificationToken: e.target.value })}
              placeholder="Token bí mật xác thực push subscription từ Google Cloud"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
            />
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={psForm.autoPushHubOnEvent}
              onChange={(e) => setPsForm({ ...psForm, autoPushHubOnEvent: e.target.checked })}
            />
            <span>Tự động đẩy ngay sang A25 Hub khi nhận review mới từ Pub/Sub</span>
          </label>
          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <span className="text-[11px] text-slate-500">
              Sự kiện gần nhất: {formatDateVn(pubsubConfig?.lastEventAt)}
            </span>
            {isAdmin && (
              <button
                type="submit"
                disabled={busy !== null}
                className="px-4 py-1.5 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419]"
              >
                Lưu Pub/Sub
              </button>
            )}
          </div>
        </form>
      </div>

      {/* JSON CONTRACT 1.2 */}
      <div className="bg-slate-900 text-slate-100 rounded-xl p-4 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-bold text-amber-300">
            JSON Contract chuẩn gửi đội A25 Hub (schemaVersion: 1.2-a25hub-connector)
          </div>
          <button
            type="button"
            onClick={handleCopyContract}
            className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1"
          >
            <Copy className="w-3.5 h-3.5" /> Sao chép JSON
          </button>
        </div>
        <pre className="text-[11px] font-mono overflow-x-auto max-h-64 text-slate-200 bg-slate-950/70 p-3 rounded-lg">
          {JSON.stringify(sampleContract, null, 2)}
        </pre>
      </div>
        </div>
      </details>
      )}
    </div>
  );
};
