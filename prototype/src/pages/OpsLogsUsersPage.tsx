import React, { useEffect, useState } from 'react';
import {
  Clock,
  Code2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Users,
} from 'lucide-react';
import { apiFetch, formatDateVn } from '../api';
import { notify } from '../components/ToastContainer';
import { PaginationBar } from '../components/PaginationBar';
import type {
  AuditLog,
  RawReviewPayload,
  RoleCode,
  SchedulerConfig,
  SyncJob,
  User,
} from '../../server/types';

interface SyncJobView extends SyncJob {
  hotelCode: string | null;
  hotelName: string;
}

interface AuditLogView extends AuditLog {
  actorName: string;
}

interface Props {
  userRoles: RoleCode[];
  roleLabels: Record<RoleCode, string>;
  initialSubTab?: 'scheduler' | 'sync-raw' | 'audit' | 'users';
}

export const OpsLogsUsersPage: React.FC<Props> = ({ userRoles, roleLabels, initialSubTab = 'scheduler' }) => {
  const [subTab, setSubTab] = useState<'scheduler' | 'sync-raw' | 'audit' | 'users'>(initialSubTab);
  const [scheduler, setScheduler] = useState<SchedulerConfig | null>(null);
  const [syncJobs, setSyncJobs] = useState<SyncJobView[]>([]);
  const [rawPayloads, setRawPayloads] = useState<RawReviewPayload[]>([]);
  const [allowRaw, setAllowRaw] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogView[]>([]);
  const [auditScope, setAuditScope] = useState<'ALL' | 'AUDITOR_AND_OPERATOR' | 'SELF_ONLY'>('SELF_ONLY');
  const [auditScopeLabel, setAuditScopeLabel] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [syncPage, setSyncPage] = useState(1);
  const [syncPageSize, setSyncPageSize] = useState(15);
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(15);
  const [usersPage, setUsersPage] = useState(1);
  const [usersPageSize, setUsersPageSize] = useState(10);
  const [users, setUsers] = useState<User[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  // Scheduler form
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [autoPurgeExpired, setAutoPurgeExpired] = useState(true);

  // New user form
  const [newUser, setNewUser] = useState({
    email: '',
    fullName: '',
    employeeCode: '',
    password: '',
    role: 'CONNECTOR_OPERATOR' as RoleCode,
  });

  const isAdmin = userRoles.includes('SYSTEM_ADMIN');
  const canOperate = isAdmin || userRoles.includes('CONNECTOR_OPERATOR');

  const loadAll = async (silent = false) => {
    try {
      const [sRes, jRes, rRes, aRes] = await Promise.all([
        apiFetch<{ scheduler: SchedulerConfig }>('/api/scheduler'),
        apiFetch<{ jobs: SyncJobView[] }>('/api/sync-jobs'),
        apiFetch<{ allowRawPayloadStorage: boolean; payloads: RawReviewPayload[] }>('/api/raw-payloads'),
        apiFetch<{
          scope?: 'ALL' | 'AUDITOR_AND_OPERATOR' | 'SELF_ONLY';
          scopeLabel?: string;
          logs: AuditLogView[];
        }>('/api/audit-logs'),
      ]);
      setScheduler(sRes.scheduler);
      setSchedEnabled(sRes.scheduler.enabled);
      setIntervalMinutes(sRes.scheduler.intervalMinutes);
      setAutoPurgeExpired(sRes.scheduler.autoPurgeExpired);
      setSyncJobs(jRes.jobs);
      setRawPayloads(rRes.payloads);
      setAllowRaw(rRes.allowRawPayloadStorage);
      setAuditLogs(aRes.logs);
      if (aRes.scope) setAuditScope(aRes.scope);
      if (aRes.scopeLabel) setAuditScopeLabel(aRes.scopeLabel);

      if (isAdmin) {
        const uRes = await apiFetch<{ users: User[] }>('/api/admin/users');
        setUsers(uRes.users);
      }
      if (!silent) {
        notify.info('Đã làm mới nhật ký kỹ thuật & vận hành');
      }
    } catch (err) {
      notify.error('Không tải được dữ liệu vận hành', (err as Error).message);
    }
  };

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    loadAll(true);
  }, []);

  const handleSaveScheduler = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save-sched');
    try {
      const res = await apiFetch<{ scheduler: SchedulerConfig }>('/api/scheduler', {
        method: 'PATCH',
        body: JSON.stringify({
          enabled: schedEnabled,
          intervalMinutes,
          autoPurgeExpired,
        }),
      });
      setScheduler(res.scheduler);
      notify.success(
        'Đã cập nhật lịch chạy Cron tự động',
        res.scheduler.enabled
          ? `Đang bật: tự chạy batchGetReviews + TTL Purge mỗi ${res.scheduler.intervalMinutes} phút.`
          : 'Đã tạm dừng lịch chạy tự động.'
      );
      await loadAll(true);
    } catch (err) {
      notify.error('Cập nhật lịch Cron thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleRunCycleNow = async () => {
    setBusy('run-now');
    try {
      const res = await apiFetch<{
        run: {
          summary: string;
          status: string;
        };
      }>('/api/scheduler/run-now', { method: 'POST' });
      notify.success('Chạy chu kỳ Cron thủ công hoàn tất', res.run.summary || `Trạng thái: ${res.run.status}`);
      await loadAll(true);
    } catch (err) {
      notify.error('Chạy chu kỳ Cron thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('create-user');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          email: newUser.email,
          fullName: newUser.fullName,
          employeeCode: newUser.employeeCode || undefined,
          password: newUser.password,
          roles: [newUser.role],
        }),
      });
      notify.success('Tạo tài khoản PCNTT thành công', `${newUser.email} (${roleLabels[newUser.role]})`);
      setNewUser({ email: '', fullName: '', employeeCode: '', password: '', role: 'CONNECTOR_OPERATOR' });
      await loadAll(true);
    } catch (err) {
      notify.error('Tạo tài khoản thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const handleToggleUserActive = async (u: User) => {
    setBusy(`user-${u.id}`);
    try {
      await apiFetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      notify.success(
        u.isActive ? 'Đã khóa tài khoản' : 'Đã mở khóa tài khoản',
        `${u.fullName} (${u.email})`
      );
      await loadAll(true);
    } catch (err) {
      notify.error('Cập nhật trạng thái tài khoản thất bại', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    setAuditPage(1);
  }, [auditSearch]);

  const filteredAuditLogs = auditLogs.filter((log) => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      log.actorName.toLowerCase().includes(q) ||
      log.action.toLowerCase().includes(q) ||
      log.entityType.toLowerCase().includes(q) ||
      log.entityId.toLowerCase().includes(q) ||
      (log.actorRoleSnapshot ?? '').toLowerCase().includes(q)
    );
  });

  const safeSyncPage = Math.min(syncPage, Math.max(1, Math.ceil(syncJobs.length / syncPageSize)));
  const paginatedSyncJobs = syncJobs.slice((safeSyncPage - 1) * syncPageSize, safeSyncPage * syncPageSize);

  const safeAuditPage = Math.min(auditPage, Math.max(1, Math.ceil(filteredAuditLogs.length / auditPageSize)));
  const paginatedAuditLogs = filteredAuditLogs.slice(
    (safeAuditPage - 1) * auditPageSize,
    safeAuditPage * auditPageSize
  );

  const safeUsersPage = Math.min(usersPage, Math.max(1, Math.ceil(users.length / usersPageSize)));
  const paginatedUsers = users.slice((safeUsersPage - 1) * usersPageSize, safeUsersPage * usersPageSize);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Lịch chạy tự động, Lịch sử & Quản lý tài khoản</h1>
          <p className="text-xs text-slate-500 mt-1">
            Hẹn giờ tự động lấy đánh giá hằng ngày, tra cứu lịch sử hoạt động và cấp/khóa tài khoản cho nhân sự các phòng ban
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

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 pb-1 text-xs">
        {[
          { id: 'scheduler', label: '1. Hẹn giờ chạy tự động', icon: Clock },
          { id: 'sync-raw', label: `2. Lịch sử lấy đánh giá (${syncJobs.length})`, icon: Code2 },
          { id: 'audit', label: `3. Nhật ký thao tác (${auditLogs.length})`, icon: Shield },
          ...(isAdmin ? [{ id: 'users', label: `4. Quản lý tài khoản (${users.length})`, icon: Users }] : []),
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3.5 py-2.5 rounded-xl font-semibold inline-flex items-center gap-1.5 transition ${
                active
                  ? 'bg-[#8b1e24] text-white shadow-sm'
                  : 'bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-50 hover:border-slate-300 shadow-2xs'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: SCHEDULER */}
      {subTab === 'scheduler' && (
        <div className="max-w-2xl">
          <form onSubmit={handleSaveScheduler} className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#8b1e24]" /> Lịch chạy đồng bộ định kỳ (Cron Scheduler)
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${scheduler?.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
                {scheduler?.enabled ? 'ĐANG CHẠY' : 'TẠM DỪNG'}
              </span>
            </div>

            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
              <input
                type="checkbox"
                disabled={!canOperate}
                checked={schedEnabled}
                onChange={(e) => setSchedEnabled(e.target.checked)}
              />
              <span className="font-semibold text-slate-800">Bật tự động chạy batchGetReviews theo chu kỳ</span>
            </label>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Chu kỳ chạy (phút, từ 5 đến 1440)</label>
              <input
                type="number"
                min={5}
                max={1440}
                disabled={!canOperate}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>

            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
              <input
                type="checkbox"
                disabled={!canOperate}
                checked={autoPurgeExpired}
                onChange={(e) => setAutoPurgeExpired(e.target.checked)}
              />
              <span className="font-semibold text-slate-800">Tự động chạy dọn dẹp dữ liệu hết hạn TTL trong mỗi chu kỳ</span>
            </label>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
              <div>Lần chạy gần nhất: <strong>{formatDateVn(scheduler?.lastRunAt)}</strong></div>
              <div>Trạng thái gần nhất: <strong>{scheduler?.lastRunStatus || '—'}</strong></div>
              <div>Tóm tắt: <span>{scheduler?.lastRunSummary || 'Chưa chạy'}</span></div>
            </div>

            {canOperate && (
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleRunCycleNow}
                  className="px-3 py-2 rounded-lg bg-slate-800 text-white font-semibold hover:bg-slate-900 inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" /> Chạy 1 chu kỳ ngay
                </button>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="px-4 py-2 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419] inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" /> Lưu cấu hình Cron
                </button>
              </div>
            )}
          </form>
        </div>
      )}

      {/* TAB 2: SYNC JOBS & RAW JSON PAYLOADS */}
      {subTab === 'sync-raw' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] font-bold text-sm text-slate-900">
              Lịch sử đồng bộ Google Business Profile (sync_jobs)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Thời điểm</th>
                    <th className="px-4 py-3 font-semibold">Chi nhánh / Location</th>
                    <th className="px-4 py-3 font-semibold">API Method / Trigger</th>
                    <th className="px-4 py-3 font-semibold">Kéo / Mới / Sửa</th>
                    <th className="px-4 py-3 font-semibold">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedSyncJobs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                        Chưa có lượt đồng bộ nào.
                      </td>
                    </tr>
                  ) : (
                    paginatedSyncJobs.map((j) => (
                      <tr key={j.id} className="hover:bg-rose-50/25 transition-colors">
                        <td className="px-4 py-2 whitespace-nowrap text-slate-600">{formatDateVn(j.startedAt)}</td>
                        <td className="px-4 py-2">
                          <span className="font-mono font-semibold text-[#8b1e24] mr-1">{j.hotelCode || ''}</span>
                          {j.hotelName}
                        </td>
                        <td className="px-4 py-2 font-mono text-[11px]">{j.apiMethod} • {j.triggerType}</td>
                        <td className="px-4 py-2 font-mono">{j.fetchedCount} / +{j.insertedCount} / ~{j.updatedCount}</td>
                        <td className="px-4 py-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${j.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                            {j.status}
                          </span>
                          {j.errorLog && <div className="text-[10px] text-red-600 mt-0.5">{j.errorLog}</div>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <PaginationBar
              totalItems={syncJobs.length}
              currentPage={safeSyncPage}
              pageSize={syncPageSize}
              onPageChange={setSyncPage}
              onPageSizeChange={setSyncPageSize}
              itemLabel="lượt đồng bộ"
            />
          </div>

          {isAdmin && (
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] flex items-center justify-between">
              <div className="font-bold text-sm text-slate-900">
                Tầng 1: Nguyên văn Google API Payload (raw_review_payloads — Chỉ hiện với Admin)
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${allowRaw ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                Policy allowRawPayloadStorage: {allowRaw ? 'ĐANG BẬT' : 'ĐANG TẮT (0 bản ghi mới)'}
              </span>
            </div>
            <div className="p-4 space-y-2 text-xs">
              {rawPayloads.length === 0 ? (
                <div className="text-slate-400">
                  Chưa có bản ghi Raw JSON nào (đúng chuẩn an toàn khi cờ allowRawPayloadStorage = false).
                </div>
              ) : (
                rawPayloads.slice(0, 10).map((rp) => (
                  <details key={rp.id} className="border border-slate-200 rounded-lg p-2.5">
                    <summary className="cursor-pointer font-mono text-[11px] text-slate-800">
                      {rp.apiMethod} • {rp.id} • {formatDateVn(rp.fetchedAt)} • Hết hạn TTL: {formatDateVn(rp.expiresAt)}
                    </summary>
                    <pre className="mt-2 bg-slate-950 text-slate-100 p-2.5 rounded text-[10px] overflow-x-auto max-h-48">
                      {JSON.stringify(rp.rawPayload, null, 2)}
                    </pre>
                  </details>
                ))
              )}
            </div>
          </div>
          )}
        </div>
      )}

      {/* TAB 3: IMMUTABLE TECHNICAL AUDIT LOGS (ROLE-SCOPED RBAC) */}
      {subTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden a25-fade-up">
          <div className="px-5 py-4 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-bold text-sm text-slate-900 flex flex-wrap items-center gap-2">
                <span>
                  {isAdmin
                    ? 'Nhật ký kỹ thuật bất biến (audit_logs — trigger PostgreSQL cấm UPDATE/DELETE)'
                    : 'Nhật ký hoạt động hệ thống (Lưu lịch sử thao tác, không thể chỉnh sửa)'}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                    auditScope === 'ALL'
                      ? 'bg-rose-100 text-[#8b1e24]'
                      : auditScope === 'AUDITOR_AND_OPERATOR'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {auditScopeLabel ||
                    (auditScope === 'ALL'
                      ? 'Phạm vi: Toàn bộ hệ thống'
                      : auditScope === 'AUDITOR_AND_OPERATOR'
                        ? 'Phạm vi: Giám sát & Vận hành Connector'
                        : 'Phạm vi: Chỉ thao tác của bạn')}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Phân quyền chuẩn: <strong>Vận hành Connector</strong> chỉ xem nhật ký của mình •{' '}
                <strong>Giám sát/Kiểm toán</strong> xem của Giám sát & Vận hành • <strong>Admin</strong> xem toàn bộ hệ thống.
              </div>
            </div>
            <input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Lọc theo người thao tác, hành động..."
              className="px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/25 focus:border-[#8b1e24]"
            />
          </div>
          {/* Mobile Audit Cards (< md) */}
          <div className="md:hidden divide-y divide-slate-100">
            {paginatedAuditLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">Không có nhật ký thao tác nào phù hợp.</div>
            ) : (
              paginatedAuditLogs.map((log) => (
                <div key={log.id} className="p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 truncate">{log.actorName}</span>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        log.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-800 break-all">{log.action}</span>
                    <span className="text-slate-400">{formatDateVn(log.createdAt)}</span>
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 break-all">
                    {log.entityType}:{log.entityId} {log.actorRoleSnapshot ? `• ${log.actorRoleSnapshot}` : ''}
                  </div>
                  {log.errorDetail && <div className="text-[10px] text-red-600">{log.errorDetail}</div>}
                </div>
              ))
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Thời gian</th>
                  <th className="px-4 py-3 font-semibold">Người thao tác</th>
                  <th className="px-4 py-3 font-semibold">Hành động</th>
                  <th className="px-4 py-3 font-semibold">Đối tượng</th>
                  <th className="px-4 py-3 font-semibold">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedAuditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                      Không có nhật ký thao tác nào phù hợp.
                    </td>
                  </tr>
                ) : (
                  paginatedAuditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-rose-50/25 transition-colors">
                    <td className="px-4 py-2 whitespace-nowrap text-slate-500">{formatDateVn(log.createdAt)}</td>
                    <td className="px-4 py-2">
                      <div className="font-semibold text-slate-800">{log.actorName}</div>
                      <div className="text-[10px] text-slate-400">{log.actorRoleSnapshot}</div>
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-800">{log.action}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-600">
                      {log.entityType}:{log.entityId}
                    </td>
                    <td className="px-4 py-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${log.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                        {log.status}
                      </span>
                      {log.errorDetail && <div className="text-[10px] text-red-600 mt-0.5">{log.errorDetail}</div>}
                    </td>
                  </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar
            totalItems={filteredAuditLogs.length}
            currentPage={safeAuditPage}
            pageSize={auditPageSize}
            onPageChange={setAuditPage}
            onPageSizeChange={setAuditPageSize}
            itemLabel="nhật ký"
          />
        </div>
      )}

      {/* TAB 4: PCNTT USERS (3 TECHNICAL ROLES) */}
      {subTab === 'users' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleCreateUser} className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3 text-xs h-fit">
            <div className="font-bold text-sm text-slate-900 flex items-center gap-1.5 border-b border-slate-100 pb-2.5">
              <Plus className="w-4 h-4 text-[#8b1e24]" /> Tạo tài khoản PCNTT mới
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Email *</label>
              <input
                required
                type="email"
                value={newUser.email}
                onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                placeholder="ops.pcntt@a25hotels.vn"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Họ và tên *</label>
              <input
                required
                value={newUser.fullName}
                onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
                placeholder="Nguyễn Văn A"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Vai trò kỹ thuật (3 vai trò chuẩn BA)</label>
              <select
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value as RoleCode })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="SYSTEM_ADMIN">{roleLabels.SYSTEM_ADMIN}</option>
                <option value="CONNECTOR_OPERATOR">{roleLabels.CONNECTOR_OPERATOR}</option>
                <option value="AUDITOR_VIEWER">{roleLabels.AUDITOR_VIEWER}</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Mật khẩu khởi tạo (≥ 6 ký tự) *</label>
              <input
                required
                type="password"
                minLength={6}
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy !== null}
              className="w-full py-2 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419]"
            >
              Tạo tài khoản
            </button>
          </form>

          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-slate-50/90 to-[#fcfaf5] font-bold text-sm text-slate-900">
              Danh sách tài khoản vận hành Connector ({users.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Nhân sự</th>
                    <th className="px-4 py-3 font-semibold">Vai trò RBAC</th>
                    <th className="px-4 py-3 font-semibold">Trạng thái</th>
                    <th className="px-4 py-3 font-semibold text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-rose-50/25 transition-colors">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{u.fullName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="px-4 py-2.5">
                        {u.roles.map((r) => (
                          <span key={r} className="inline-block mr-1 px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold text-[10px]">
                            {roleLabels[r] || r}
                          </span>
                        ))}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${u.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                          {u.isActive ? 'HOẠT ĐỘNG' : 'ĐÃ KHÓA'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => handleToggleUserActive(u)}
                          className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 font-semibold"
                        >
                          {u.isActive ? 'Khóa' : 'Mở khóa'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              totalItems={users.length}
              currentPage={safeUsersPage}
              pageSize={usersPageSize}
              onPageChange={setUsersPage}
              onPageSizeChange={setUsersPageSize}
              pageSizeOptions={[10, 20, 50]}
              itemLabel="tài khoản"
            />
          </div>
        </div>
      )}
    </div>
  );
};
