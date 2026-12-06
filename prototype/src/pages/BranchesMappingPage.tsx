import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CloudDownload,
  Database,
  Download,
  Edit3,
  Layers,
  MapPin,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedCsv, formatDateVn } from '../api';
import { notify } from '../components/ToastContainer';
import { PaginationBar } from '../components/PaginationBar';
import type { GoogleAccountRole, GoogleConnection, GoogleLocation, Hotel, RoleCode, SyncJob } from '../../server/types';

interface HotelMappingRow extends Hotel {
  googleLocation: GoogleLocation | null;
  googleConnectionLabel: string | null;
  syncedReviewCount: number;
  latestSyncJob: SyncJob | null;
}

interface Props {
  userRoles: RoleCode[];
}

export const BranchesMappingPage: React.FC<Props> = ({ userRoles }) => {
  const [hotels, setHotels] = useState<HotelMappingRow[]>([]);
  const [connections, setConnections] = useState<GoogleConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [regionFilter, setRegionFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Add/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingHotel, setEditingHotel] = useState<HotelMappingRow | null>(null);
  const [form, setForm] = useState({
    hotelCode: '',
    name: '',
    region: 'Hà Nội',
    address: '',
    latitude: '',
    longitude: '',
    hubHotelId: '',
    googleConnectionId: '',
    googleAccountId: '',
    googleAccountRole: 'OWNER' as GoogleAccountRole,
    googleLocationId: '',
    googlePlaceId: '',
  });

  // Hub sync modal
  const [hubModalOpen, setHubModalOpen] = useState(false);
  const [hubBranchesUrl, setHubBranchesUrl] = useState('https://api-hub.a25hotels.vn/api/branches');
  const [hubBearerToken, setHubBearerToken] = useState('');
  const [hubJsonInput, setHubJsonInput] = useState('');
  const [syncingHub, setSyncingHub] = useState(false);

  // CSV Mapping Import modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);

  const isAdmin = userRoles.includes('SYSTEM_ADMIN');
  const canOperate = isAdmin || userRoles.includes('CONNECTOR_OPERATOR');

  const loadData = async (silent = false) => {
    setLoading(true);
    try {
      const res = await apiFetch<{ hotels: HotelMappingRow[]; connections: GoogleConnection[] }>('/api/hotels');
      setHotels(res.hotels);
      setConnections(res.connections);
      if (!silent) {
        notify.info('Đã làm mới bảng Mapping chi nhánh', `Hiện có ${res.hotels.length} chi nhánh.`);
      }
    } catch (err) {
      notify.error('Không tải được danh sách chi nhánh', (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(true);
  }, []);

  const regions = useMemo(() => Array.from(new Set(hotels.map((h) => h.region).filter(Boolean))), [hotels]);

  const filteredHotels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hotels.filter((h) => {
      if (regionFilter && h.region !== regionFilter) return false;
      if (!q) return true;
      return (
        h.hotelCode.toLowerCase().includes(q) ||
        h.name.toLowerCase().includes(q) ||
        h.address.toLowerCase().includes(q) ||
        (h.hubHotelId ?? '').toLowerCase().includes(q) ||
        (h.googleLocation?.googleLocationId ?? '').toLowerCase().includes(q)
      );
    });
  }, [hotels, search, regionFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, regionFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredHotels.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedHotels = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredHotels.slice(start, start + pageSize);
  }, [filteredHotels, safePage, pageSize]);

  const allOnPageSelected =
    paginatedHotels.length > 0 && paginatedHotels.every((h) => selectedIds.includes(h.id));

  const openCreateModal = () => {
    setEditingHotel(null);
    setForm({
      hotelCode: '',
      name: '',
      region: 'Hà Nội',
      address: '',
      latitude: '',
      longitude: '',
      hubHotelId: '',
      googleConnectionId: connections[0]?.id ?? '',
      googleAccountId: connections[0]?.googleAccountId ?? '',
      googleAccountRole: 'OWNER',
      googleLocationId: '',
      googlePlaceId: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (h: HotelMappingRow) => {
    setEditingHotel(h);
    setForm({
      hotelCode: h.hotelCode,
      name: h.name,
      region: h.region,
      address: h.address,
      latitude: h.latitude !== null ? String(h.latitude) : '',
      longitude: h.longitude !== null ? String(h.longitude) : '',
      hubHotelId: h.hubHotelId ?? '',
      googleConnectionId: h.googleLocation?.googleConnectionId ?? connections[0]?.id ?? '',
      googleAccountId: h.googleLocation?.googleAccountId ?? '',
      googleAccountRole: h.googleLocation?.googleAccountRole ?? 'OWNER',
      googleLocationId: h.googleLocation?.googleLocationId ?? '',
      googlePlaceId: h.googleLocation?.googlePlaceId ?? '',
    });
    setModalOpen(true);
  };

  const handleSaveHotel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('save');
    try {
      const payload = {
        hotelCode: form.hotelCode.trim(),
        name: form.name.trim(),
        region: form.region.trim(),
        address: form.address.trim(),
        latitude: form.latitude.trim() === '' ? null : Number(form.latitude),
        longitude: form.longitude.trim() === '' ? null : Number(form.longitude),
        hubHotelId: form.hubHotelId.trim() || null,
        googleConnectionId: form.googleConnectionId || undefined,
        googleAccountId: form.googleAccountId.trim() || undefined,
        googleAccountRole: form.googleAccountRole,
        googleLocationId: form.googleLocationId.trim() || undefined,
        googlePlaceId: form.googlePlaceId.trim() || null,
      };
      if (editingHotel) {
        await apiFetch(`/api/hotels/${encodeURIComponent(editingHotel.id)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify.success('Cập nhật mapping chi nhánh thành công', `${form.hotelCode} — ${form.name}`);
      } else {
        await apiFetch('/api/hotels', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify.success('Thêm chi nhánh mới thành công', `${form.hotelCode} — ${form.name}`);
      }
      setModalOpen(false);
      await loadData(true);
    } catch (err) {
      notify.error('Lưu chi nhánh thất bại', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncSingle = async (h: HotelMappingRow) => {
    setBusyId(h.id);
    try {
      const res = await apiFetch<{ syncJob: SyncJob }>(`/api/hotels/${encodeURIComponent(h.id)}/sync`, {
        method: 'POST',
        body: JSON.stringify({ incremental: false }),
      });
      if (res.syncJob.status === 'FAILED') {
        notify.error(`Đồng bộ ${h.hotelCode} thất bại`, res.syncJob.errorLog || 'Lỗi từ Google API');
      } else {
        notify.success(
          `Đồng bộ ${h.hotelCode} thành công`,
          `Kéo ${res.syncJob.fetchedCount} đánh giá (Thêm mới: ${res.syncJob.insertedCount}, Cập nhật: ${res.syncJob.updatedCount}).`
        );
      }
      await loadData(true);
    } catch (err) {
      notify.error(`Đồng bộ ${h.hotelCode} thất bại`, (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleTestAccess = async (h: HotelMappingRow) => {
    setBusyId(`test-${h.id}`);
    try {
      const res = await apiFetch<{
        accessOk: boolean;
        quotaStatus: string;
        httpStatus: number;
        diagnosticMessage: string;
      }>(`/api/hotels/${encodeURIComponent(h.id)}/test-access`, { method: 'POST' });
      if (res.accessOk) {
        notify.success(`Kiểm thử quyền & Quota ${h.hotelCode}: ĐẠT`, res.diagnosticMessage);
      } else {
        notify.error(`Kiểm thử ${h.hotelCode} lỗi (${res.quotaStatus})`, res.diagnosticMessage);
      }
      await loadData(true);
    } catch (err) {
      notify.error(`Kiểm thử quyền ${h.hotelCode} thất bại`, (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleExportMappingCsv = async () => {
    try {
      await downloadAuthenticatedCsv(
        '/api/hotels/mapping-csv',
        'a25-branch-mapping-67.csv',
        'Xuất bảng Mapping CSV thành công'
      );
    } catch {
      // toast already handled
    }
  };

  const handleImportMappingCsv = async () => {
    setImportingCsv(true);
    try {
      const res = await apiFetch<{
        result: { created: number; updated: number; skipped: number; totalRows: number };
      }>('/api/hotels/mapping-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      notify.success(
        'Nhập CSV Mapping chi nhánh thành công',
        `Xử lý ${res.result.totalRows} dòng — Tạo mới: ${res.result.created}, Cập nhật: ${res.result.updated}, Bỏ qua: ${res.result.skipped}.`
      );
      setCsvModalOpen(false);
      setCsvText('');
      await loadData(true);
    } catch (err) {
      notify.error('Nhập CSV Mapping thất bại', (err as Error).message);
    } finally {
      setImportingCsv(false);
    }
  };

  const handleDeleteHotel = async (h: HotelMappingRow) => {
    if (!window.confirm(`Xóa vĩnh viễn chi nhánh "${h.hotelCode} — ${h.name}" khỏi cả Web và PostgreSQL?`)) {
      return;
    }
    setBusyId(`del-${h.id}`);
    try {
      const res = await apiFetch<{ deletedHotelCode: string; remainingHotels: number }>(
        `/api/hotels/${encodeURIComponent(h.id)}`,
        { method: 'DELETE' }
      );
      notify.warning(
        `Đã xóa chi nhánh ${res.deletedHotelCode}`,
        `Đã xóa đồng bộ cả Web và PostgreSQL. Còn lại ${res.remainingHotels} chi nhánh.`
      );
      setSelectedIds((prev) => prev.filter((id) => id !== h.id));
      await loadData(true);
    } catch (err) {
      notify.error('Xóa chi nhánh thất bại', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleClearAllHotels = async () => {
    if (
      !window.confirm(
        `CẢNH BÁO: Xóa TOÀN BỘ ${hotels.length} chi nhánh khỏi cả Web và PostgreSQL? (Tài khoản và cấu hình Hub/OAuth vẫn giữ nguyên)`
      )
    ) {
      return;
    }
    setBusyId('clear-all');
    try {
      const res = await apiFetch<{ deletedHotels: number }>('/api/hotels', { method: 'DELETE' });
      notify.warning(
        'Đã xóa sạch toàn bộ chi nhánh',
        `Đã xóa ${res.deletedHotels} chi nhánh khỏi cả bộ nhớ Web và PostgreSQL.`
      );
      setSelectedIds([]);
      await loadData(true);
    } catch (err) {
      notify.error('Xóa toàn bộ chi nhánh thất bại', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleReloadFromDb = async () => {
    setBusyId('reload-db');
    try {
      const res = await apiFetch<{ hotels: number; googleLocations: number; reviews: number }>(
        '/api/system/reload-from-db',
        { method: 'POST' }
      );
      notify.success(
        'Đã đọc lại dữ liệu mới nhất từ PostgreSQL',
        `Chi nhánh: ${res.hotels} • Hồ sơ Google: ${res.googleLocations} • Đánh giá: ${res.reviews}.`
      );
      await loadData(true);
    } catch (err) {
      notify.error('Đọc lại từ PostgreSQL thất bại', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleBatchSync = async () => {
    setBusyId('batch');
    try {
      const res = await apiFetch<{
        totalLocations: number;
        batchApiCalls: number;
        insertedCount: number;
        updatedCount: number;
        errorCount: number;
      }>('/api/sync/batch', {
        method: 'POST',
        body: JSON.stringify({ hotelIds: selectedIds.length > 0 ? selectedIds : undefined }),
      });
      notify.success(
        'Hoàn tất batchGetReviews (tối đa 50 KS/lô)',
        `Đã xử lý ${res.totalLocations} địa điểm trong ${res.batchApiCalls} lô — Mới: ${res.insertedCount}, Cập nhật: ${res.updatedCount}, Lỗi: ${res.errorCount}.`
      );
      await loadData(true);
    } catch (err) {
      notify.error('Chạy batchGetReviews thất bại', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncFromHub = async (mode: 'URL' | 'JSON') => {
    setSyncingHub(true);
    try {
      let body: Record<string, unknown> = {};
      if (mode === 'JSON') {
        const parsed = JSON.parse(hubJsonInput);
        const branches = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.data)
            ? parsed.data
            : Array.isArray(parsed?.branches)
              ? parsed.branches
              : [];
        if (branches.length === 0) {
          throw new Error('JSON dán vào không chứa mảng chi nhánh hợp lệ.');
        }
        body = { branches };
      } else {
        body = {
          branchesUrl: hubBranchesUrl.trim() || undefined,
          bearerToken: hubBearerToken.trim() || undefined,
        };
      }

      const res = await apiFetch<{
        result: { created: number; updated: number; skippedFallback: number; totalIncoming: number };
      }>('/api/hub/sync-branches', { method: 'POST', body: JSON.stringify(body) });

      notify.success(
        'Đồng bộ chi nhánh từ A25 Hub thành công',
        `Xử lý ${res.result.totalIncoming} bản ghi — Tạo mới: ${res.result.created}, Cập nhật: ${res.result.updated}, Bỏ qua: ${res.result.skippedFallback}.`
      );
      setHubModalOpen(false);
      await loadData(true);
    } catch (err) {
      notify.error('Đồng bộ chi nhánh từ A25 Hub thất bại', (err as Error).message);
    } finally {
      setSyncingHub(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Danh sách chi nhánh A25 & Liên kết Google Maps</h1>
          <p className="text-xs text-slate-500 mt-1">
            Quản lý danh sách 67+ khách sạn, lấy tự động từ A25 Hub, xuất file Excel (CSV) gửi CSKH rà soát và bấm lấy đánh giá Google
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadData(false)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 hover:border-slate-300 shadow-2xs transition inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Làm mới
          </button>
          {canOperate && (
            <>
              <button
                type="button"
                onClick={handleExportMappingCsv}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 hover:border-slate-300 shadow-2xs transition inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Tải danh sách (CSV)
              </button>
              <button
                type="button"
                onClick={() => setCsvModalOpen(true)}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 hover:border-slate-300 shadow-2xs transition inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" /> Nạp từ file CSV
              </button>
              <button
                type="button"
                onClick={() => setHubModalOpen(true)}
                className="px-3 py-2 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-semibold hover:bg-blue-100 transition inline-flex items-center gap-1.5"
              >
                <CloudDownload className="w-3.5 h-3.5" /> Lấy DS từ A25 Hub
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="px-3 py-2 rounded-xl bg-slate-800 text-white text-xs font-semibold hover:bg-slate-900 shadow-2xs transition inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm chi nhánh
              </button>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={handleReloadFromDb}
                    className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50 transition inline-flex items-center gap-1.5"
                    title="Tải lại trực tiếp dữ liệu từ PostgreSQL (sau khi bạn sửa/xóa tay trong DBeaver)"
                  >
                    <Database className="w-3.5 h-3.5" /> Đọc lại từ SQL
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null || hotels.length === 0}
                    onClick={handleClearAllHotels}
                    className="px-3 py-2 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 disabled:opacity-40 transition inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Xóa sạch chi nhánh
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={busyId !== null || hotels.length === 0}
                onClick={handleBatchSync}
                className="px-3.5 py-2 rounded-xl bg-[#8b1e24] text-white text-xs font-semibold hover:bg-[#6c1419] disabled:opacity-50 shadow-sm transition inline-flex items-center gap-1.5"
              >
                <Layers className="w-3.5 h-3.5" />
                {busyId === 'batch'
                  ? 'Đang lấy đánh giá...'
                  : selectedIds.length > 0
                    ? `Lấy đánh giá (${selectedIds.length} KS đã chọn)`
                    : 'Lấy đánh giá tất cả'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-3.5 flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm mã A25, tên cơ sở, Hub ID, Google Location ID..."
            className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/25 focus:border-[#8b1e24]"
          />
        </div>
        <select
          value={regionFilter}
          onChange={(e) => setRegionFilter(e.target.value)}
          className="px-3.5 py-2 border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/25 focus:border-[#8b1e24]"
        >
          <option value="">Tất cả khu vực ({hotels.length})</option>
          {regions.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        {selectedIds.length > 0 && (
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="text-[#8b1e24] font-semibold hover:underline"
          >
            Bỏ chọn ({selectedIds.length})
          </button>
        )}
      </div>

      {/* Table (Desktop) & Card List (Mobile) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        {/* Mobile Card View (< md) */}
        <div className="md:hidden divide-y divide-slate-100">
          {loading && hotels.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">Đang tải danh sách chi nhánh...</div>
          ) : filteredHotels.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              <Building2 className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <div className="font-semibold text-slate-700">Danh sách chi nhánh hiện đang trống</div>
              <div className="text-[11px] mt-1">
                Bấm nút <strong>“Lấy DS từ A25 Hub”</strong> ở trên để đồng bộ danh sách khách sạn trực tiếp từ A25 Hub.
              </div>
            </div>
          ) : (
            paginatedHotels.map((h) => (
              <div key={h.id} className="p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(h.id)}
                    onChange={() => toggleSelect(h.id)}
                    className="mt-1 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900 leading-snug">
                      <span className="font-mono text-[#8b1e24] mr-1.5">{h.hotelCode}</span>
                      {h.name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      {h.region} • {h.address || 'Chưa có địa chỉ'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pl-6">
                  {h.hubHotelId ? (
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-800 font-mono text-[10px] font-semibold">
                      Hub: {h.hubHotelId}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 text-[10px] font-semibold">
                      Chưa gắn Hub
                    </span>
                  )}

                  {h.googleLocation ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        h.googleLocation.connectionStatus === 'CONNECTED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {isAdmin
                        ? `Maps: ${h.googleLocation.googleLocationId}`
                        : h.googleLocation.connectionStatus === 'CONNECTED'
                          ? 'Đã liên kết Maps'
                          : 'Chờ xác minh'}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-medium">
                      Chưa gắn Maps
                    </span>
                  )}

                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-semibold">
                    {h.syncedReviewCount} đánh giá
                  </span>
                </div>

                {canOperate && (
                  <div className="flex flex-wrap items-center gap-1.5 pl-6 pt-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(h)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <Edit3 className="w-3 h-3" /> Sửa
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null || !h.googleLocation}
                      onClick={() => handleTestAccess(h)}
                      className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-[11px] font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      <ShieldCheck className="w-3 h-3" /> Kiểm tra
                    </button>
                    <button
                      type="button"
                      disabled={busyId !== null || !h.googleLocation}
                      onClick={() => handleSyncSingle(h)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#8b1e24] text-white text-[11px] font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      <Play className="w-3 h-3" /> Lấy ĐG
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => handleDeleteHotel(h)}
                        className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-[11px] font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Xóa
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Desktop Table View (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-gradient-to-r from-slate-50 to-[#fcfaf5] text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-3 py-3 w-8">
                  <input
                    type="checkbox"
                    checked={allOnPageSelected}
                    onChange={(e) => {
                      const pageIds = paginatedHotels.map((h) => h.id);
                      if (e.target.checked) {
                        setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
                      } else {
                        setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
                      }
                    }}
                    title="Chọn tất cả chi nhánh trong trang này"
                  />
                </th>
                <th className="px-3 py-3 font-semibold">Mã A25 / Tên cơ sở</th>
                <th className="px-3 py-3 font-semibold">Liên kết A25 Hub</th>
                <th className="px-3 py-3 font-semibold">{isAdmin ? 'Google Account & Location ID' : 'Trạng thái Google Maps'}</th>
                {isAdmin && <th className="px-3 py-3 font-semibold">Tọa độ (Lat/Lng)</th>}
                <th className="px-3 py-3 font-semibold">Đồng bộ gần nhất</th>
                <th className="px-3 py-3 font-semibold text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && hotels.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    Đang tải danh sách chi nhánh...
                  </td>
                </tr>
              ) : filteredHotels.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="px-4 py-10 text-center text-slate-500">
                    <Building2 className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <div className="font-semibold text-slate-700">Danh sách chi nhánh hiện đang trống</div>
                    <div className="text-[11px] mt-1">
                      Bấm nút màu xanh dương <strong>“Lấy DS từ A25 Hub”</strong> ở góc trên để đồng bộ danh sách khách sạn trực tiếp từ A25 Hub.
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedHotels.map((h) => (
                  <tr key={h.id} className="hover:bg-rose-50/25 transition-colors">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(h.id)}
                        onChange={() => toggleSelect(h.id)}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">
                        <span className="font-mono text-[#8b1e24] mr-1.5">{h.hotelCode}</span>
                        {h.name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-xs">
                        {h.region} • {h.address || 'Chưa có địa chỉ'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">
                      {h.hubHotelId ? (
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">
                          {h.hubHotelId}
                        </span>
                      ) : (
                        <span className="text-amber-600">Chưa gắn</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {h.googleLocation ? (
                        isAdmin ? (
                          <div>
                            <div className="font-mono text-[11px] text-slate-800">
                              loc: {h.googleLocation.googleLocationId}{' '}
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[9px] font-bold">
                                {h.googleLocation.googleAccountRole || 'OWNER'}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 truncate max-w-[200px]">
                              {h.googleConnectionLabel || h.googleLocation.googleAccountId}
                            </div>
                          </div>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              h.googleLocation.connectionStatus === 'CONNECTED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {h.googleLocation.connectionStatus === 'CONNECTED' ? 'Đã liên kết Maps' : 'Chờ xác minh'}
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400">Chưa gắn hồ sơ Maps</span>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                        {h.latitude !== null && h.longitude !== null ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-slate-400" />
                            {h.latitude.toFixed(4)}, {h.longitude.toFixed(4)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-800">{h.syncedReviewCount} đánh giá</div>
                      <div className="text-[10px] text-slate-500">
                        {h.latestSyncJob
                          ? `${h.latestSyncJob.status} • ${formatDateVn(h.latestSyncJob.finishedAt)}`
                          : 'Chưa đồng bộ'}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {canOperate && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(h)}
                              className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3 h-3" /> Sửa
                            </button>
                            <button
                              type="button"
                              disabled={busyId !== null || !h.googleLocation}
                              onClick={() => handleTestAccess(h)}
                              className="px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 inline-flex items-center gap-1"
                              title="Kiểm thử quyền OAuth & phát hiện Quota 0 QPM"
                            >
                              <ShieldCheck className="w-3 h-3" /> Kiểm tra
                            </button>
                            <button
                              type="button"
                              disabled={busyId !== null || !h.googleLocation}
                              onClick={() => handleSyncSingle(h)}
                              className="px-2 py-1 rounded bg-[#8b1e24] text-white hover:bg-[#6c1419] disabled:opacity-40 inline-flex items-center gap-1"
                            >
                              <Play className="w-3 h-3" /> Lấy ĐG
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                disabled={busyId !== null}
                                onClick={() => handleDeleteHotel(h)}
                                className="px-2 py-1 rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 disabled:opacity-40 inline-flex items-center gap-1"
                                title="Xóa chi nhánh khỏi cả Web và PostgreSQL"
                              >
                                <Trash2 className="w-3 h-3" /> Xóa
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          totalItems={filteredHotels.length}
          currentPage={safePage}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
          itemLabel="chi nhánh"
        />
      </div>

      {/* Add / Edit Hotel Modal */}
      {modalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900">
                {editingHotel ? `Cập nhật Mapping: ${editingHotel.hotelCode}` : 'Thêm chi nhánh & Mapping 3 khóa'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveHotel} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mã chi nhánh A25 *</label>
                  <input
                    required
                    disabled={Boolean(editingHotel)}
                    value={form.hotelCode}
                    onChange={(e) => setForm({ ...form, hotelCode: e.target.value })}
                    placeholder="VD: HN-15HBT"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Khu vực / Thành phố *</label>
                  <input
                    required
                    value={form.region}
                    onChange={(e) => setForm({ ...form, region: e.target.value })}
                    placeholder="Hà Nội / TP. Hồ Chí Minh / Đà Nẵng"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Tên cơ sở *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="A25 Hotel - 15 Hàng Bún"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Địa chỉ</label>
                  <input
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="Số nhà, đường, quận/huyện..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Vĩ độ (Latitude)</label>
                  <input
                    type="number"
                    step="any"
                    value={form.latitude}
                    onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                    placeholder="21.0432"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kinh độ (Longitude)</label>
                  <input
                    type="number"
                    step="any"
                    value={form.longitude}
                    onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                    placeholder="105.8453"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">A25 Hub Branch ID</label>
                  <input
                    value={form.hubHotelId}
                    onChange={(e) => setForm({ ...form, hubHotelId: e.target.value })}
                    placeholder="VD: HN-15HBT hoặc ID từ A25 Hub"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tài khoản Google quản lý</label>
                  <select
                    value={form.googleConnectionId}
                    onChange={(e) => {
                      const conn = connections.find((c) => c.id === e.target.value);
                      setForm({
                        ...form,
                        googleConnectionId: e.target.value,
                        googleAccountId: conn?.googleAccountId || form.googleAccountId,
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Chọn tài khoản Google --</option>
                    {connections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label} ({c.googleAccountEmail})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Google Account ID</label>
                  <input
                    value={form.googleAccountId}
                    onChange={(e) => setForm({ ...form, googleAccountId: e.target.value })}
                    placeholder="accounts/..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Google Location ID</label>
                  <input
                    value={form.googleLocationId}
                    onChange={(e) => setForm({ ...form, googleLocationId: e.target.value })}
                    placeholder="locations/..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Vai trò tài khoản Google (BA Phụ lục 1C)</label>
                  <select
                    value={form.googleAccountRole}
                    onChange={(e) => setForm({ ...form, googleAccountRole: e.target.value as GoogleAccountRole })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="PRIMARY_OWNER">PRIMARY_OWNER (Chủ sở hữu chính)</option>
                    <option value="OWNER">OWNER (Chủ sở hữu)</option>
                    <option value="MANAGER">MANAGER (Người quản lý)</option>
                    <option value="UNKNOWN">UNKNOWN (Chưa xác minh vai trò)</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={busyId === 'save'}
                  className="px-4 py-2 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419]"
                >
                  {busyId === 'save' ? 'Đang lưu...' : 'Lưu Mapping'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Sync Branches from A25 Hub Modal */}
      {hubModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900">Đồng bộ danh mục chi nhánh từ A25 Hub</h3>
              <button type="button" onClick={() => setHubModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="space-y-2">
                <label className="block font-semibold text-slate-700">
                  Cách 1: Kéo trực tiếp từ API A25 Hub (nhập hoặc dùng Token đã lưu)
                </label>
                <input
                  value={hubBranchesUrl}
                  onChange={(e) => setHubBranchesUrl(e.target.value)}
                  placeholder="https://api-hub.a25hotels.vn/api/branches"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={hubBearerToken}
                    onChange={(e) => setHubBearerToken(e.target.value)}
                    placeholder="Dán Bearer Token của A25 Hub tại đây (để trống nếu đã lưu sẵn ở mục 4)"
                    className="flex-1 px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <button
                    type="button"
                    disabled={syncingHub}
                    onClick={() => handleSyncFromHub('URL')}
                    className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    {syncingHub ? 'Đang kéo...' : 'Kéo từ Hub API'}
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-4 space-y-2">
                <label className="block font-semibold text-slate-700">
                  Cách 2: Dán JSON phản hồi từ <code className="font-mono">/api/branches</code> (nếu mạng nội bộ chặn gọi trực tiếp)
                </label>
                <textarea
                  rows={5}
                  value={hubJsonInput}
                  onChange={(e) => setHubJsonInput(e.target.value)}
                  placeholder='[{"id":"...","code":"HN-15HBT","name":"15 Hàng Bún","address":"...","latitude":21.04,"longitude":105.84}]'
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-[11px]"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={syncingHub || !hubJsonInput.trim()}
                    onClick={() => handleSyncFromHub('JSON')}
                    className="px-4 py-2 rounded-lg bg-slate-800 text-white font-semibold hover:bg-slate-900 disabled:opacity-50"
                  >
                    Nhập từ JSON Hub
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* CSV Mapping Import Modal */}
      {csvModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900">Nhập hàng loạt CSV Mapping chi nhánh (BA Phụ lục 1A/1C)</h3>
              <button type="button" onClick={() => setCsvModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600">
                Bấm <strong>“Xuất CSV Mapping”</strong> để lấy file mẫu chuẩn cột, cập nhật <code className="font-mono">googleAccountId</code>, <code className="font-mono">googleAccountRole</code>, <code className="font-mono">googleLocationId</code>, <code className="font-mono">hubHotelId</code>, <code className="font-mono">latitude</code>, <code className="font-mono">longitude</code> rồi nạp lại vào đây.
              </p>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  file.text().then((txt) => {
                    setCsvText(txt);
                    notify.info('Đã đọc tệp CSV Mapping', `${file.name} (${txt.split(/\r?\n/).length} dòng)`);
                  });
                }}
                className="block w-full text-xs text-slate-600"
              />
              <textarea
                rows={7}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="hotelCode,name,region,address,latitude,longitude,hubHotelId,googleConnectionId,googleAccountId,googleAccountRole,googleLocationId"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-[11px]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCsvModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={importingCsv || !csvText.trim()}
                  onClick={handleImportMappingCsv}
                  className="px-4 py-2 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419] disabled:opacity-50"
                >
                  {importingCsv ? 'Đang nhập...' : 'Xác nhận nhập CSV Mapping'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
