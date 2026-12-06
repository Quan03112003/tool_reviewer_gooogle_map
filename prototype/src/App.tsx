import React, { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import {
  apiFetch,
  getAuthToken,
  setAuthToken,
  setOnUnauthorized,
  type AuthSessionPayload,
} from './api';
import { ToastContainer, notify } from './components/ToastContainer';
import {
  ChristmasClickSparkles,
  ChristmasLightsGarland,
  ChristmasSnowfall,
  getInitialChristmasEnabled,
  saveChristmasEnabled,
} from './components/ChristmasAtmosphere';
import { LoginPage } from './pages/LoginPage';
import { OverviewPage } from './pages/OverviewPage';
import { GoogleConnectionsPage } from './pages/GoogleConnectionsPage';
import { BranchesMappingPage } from './pages/BranchesMappingPage';
import { PolicyAndHubPage } from './pages/PolicyAndHubPage';
import { OpsLogsUsersPage } from './pages/OpsLogsUsersPage';

type NavTab = 'overview' | 'google' | 'branches' | 'policy-hub' | 'ops-logs';

export function App() {
  const [session, setSession] = useState<AuthSessionPayload | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [opsInitialSubTab, setOpsInitialSubTab] = useState<'scheduler' | 'sync-raw' | 'audit' | 'users'>('scheduler');
  const [christmasEnabled, setChristmasEnabled] = useState<boolean>(getInitialChristmasEnabled);
  const [snowBoosted, setSnowBoosted] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Change password modal
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  const toggleChristmas = () => {
    setChristmasEnabled((prev) => {
      const next = !prev;
      saveChristmasEnabled(next);
      if (!next) setSnowBoosted(false);
      notify.info(
        next ? 'Đã bật giao diện Giáng sinh ❄️' : 'Đã chuyển về giao diện tiêu chuẩn',
        next ? 'Tuyết rơi lung linh, đèn lễ hội và hiệu ứng bấm đã sẵn sàng!' : 'Bạn có thể bật lại hiệu ứng bất cứ lúc nào.'
      );
      return next;
    });
  };

  const triggerSnowFlurry = () => {
    setSnowBoosted((prev) => {
      const next = !prev;
      notify.info(
        next ? 'Đã bật chế độ Tuyết rơi dày ❄️' : 'Quay về chế độ Tuyết rơi nhẹ nhàng',
        next ? 'Chúc tập thể A25 Hotel một mùa Giáng sinh an lành!' : 'Tuyết rơi êm dịu để tiện theo dõi số liệu.'
      );
      return next;
    });
  };

  useEffect(() => {
    setOnUnauthorized(() => {
      setSession(null);
    });

    // Check Google OAuth redirect feedback in URL
    const params = new URLSearchParams(window.location.search);
    const connectedEmail = params.get('googleConnected');
    const oauthErr = params.get('googleOAuthError');
    if (connectedEmail) {
      notify.success('Kết nối tài khoản Google OAuth 2.0 thành công', `Đã cấp quyền tài khoản: ${connectedEmail}`);
      setActiveTab('google');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (oauthErr) {
      notify.error('Kết nối Google OAuth 2.0 thất bại', oauthErr);
      setActiveTab('google');
      window.history.replaceState({}, '', window.location.pathname);
    }

    const token = getAuthToken();
    if (!token) {
      setBootstrapping(false);
      return;
    }

    apiFetch<AuthSessionPayload>('/api/auth/me')
      .then((res) => setSession(res))
      .catch(() => {
        setAuthToken(null);
        setSession(null);
      })
      .finally(() => setBootstrapping(false));
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout network error
    }
    setAuthToken(null);
    setSession(null);
    notify.info('Đã đăng xuất an toàn', 'Token phiên làm việc đã được thu hồi.');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPwd(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      notify.success('Đổi mật khẩu thành công', 'Mật khẩu mới đã được mã hóa lưu vào hệ thống.');
      setCurrentPassword('');
      setNewPassword('');
      setPwdModalOpen(false);
    } catch (err) {
      notify.error('Đổi mật khẩu thất bại', (err as Error).message);
    } finally {
      setSavingPwd(false);
    }
  };

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-[#12261e] flex items-center justify-center text-amber-100 text-sm">
        <ToastContainer />
        Đang khởi động hệ thống A25 Google Maps...
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <ToastContainer />
        <LoginPage
          christmasEnabled={christmasEnabled}
          onToggleChristmas={toggleChristmas}
          onLoginSuccess={(s) => {
            setSession(s);
            notify.success('Đăng nhập thành công', `Xin chào ${s.user.fullName}`);
          }}
        />
      </>
    );
  }

  const navItems: Array<{
    id: NavTab;
    label: string;
    shortLabel: string;
    desc: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: '1. Dashboard & Tổng quan', shortLabel: 'Tổng quan', desc: 'Biểu đồ, chỉ số & thao tác nhanh', icon: Activity },
    { id: 'google', label: '2. Tài khoản Google Maps', shortLabel: 'Google', desc: 'Kết nối Gmail quản lý cơ sở', icon: KeyRound },
    { id: 'branches', label: '3. Danh sách chi nhánh A25', shortLabel: 'Chi nhánh', desc: 'Gắn mã Hub & hồ sơ Maps', icon: Building2 },
    { id: 'policy-hub', label: '4. Gửi A25 Hub & Quy định', shortLabel: 'A25 Hub', desc: 'Đẩy dữ liệu & đối chiếu lỗi', icon: ShieldCheck },
    { id: 'ops-logs', label: '5. Lịch tự động & Nhật ký', shortLabel: 'Nhật ký', desc: 'Hẹn giờ, audit log & tài khoản', icon: Terminal },
  ];

  const activeNav = navItems.find((n) => n.id === activeTab) ?? navItems[0];

  const selectTab = (id: NavTab) => {
    setActiveTab(id);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div
      className={`min-h-screen flex flex-col lg:flex-row relative overflow-x-clip ${
        christmasEnabled
          ? 'bg-gradient-to-br from-[#fdfbf6] via-[#f8faf9] to-rose-50/40'
          : 'bg-slate-100'
      }`}
    >
      <ToastContainer />
      <ChristmasSnowfall enabled={christmasEnabled} boosted={snowBoosted} />
      <ChristmasClickSparkles enabled={christmasEnabled} />

      {/* Mobile Compact Sticky Top Bar (< lg) */}
      <header
        className={`lg:hidden sticky top-0 z-30 text-white px-3.5 h-14 flex items-center justify-between gap-2 shadow-md ${
          christmasEnabled
            ? 'bg-gradient-to-r from-[#112c20] via-[#1c2f27] to-[#5e1419]'
            : 'bg-slate-950'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Mở menu điều hướng"
            className="p-2 -ml-1 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#9e232a] to-[#681217] border border-amber-300/45 flex items-center justify-center font-extrabold text-amber-300 text-xs shrink-0">
            A25
          </div>
          <div className="min-w-0">
            <div className="font-bold text-xs text-white truncate flex items-center gap-1">
              <span>{activeNav.shortLabel}</span>
              {christmasEnabled && <span className="text-xs a25-swing">🎄</span>}
            </div>
            <div className="text-[10px] text-amber-200/85 truncate">{session.user.fullName}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {christmasEnabled && (
            <button
              type="button"
              onClick={triggerSnowFlurry}
              title={snowBoosted ? 'Tuyết dày đang bật' : 'Thả thêm tuyết rơi'}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                snowBoosted
                  ? 'bg-amber-300/25 border-amber-200/60 text-white'
                  : 'bg-white/10 border-white/20 text-amber-100'
              }`}
            >
              ❄️
            </button>
          )}
          <button
            type="button"
            onClick={toggleChristmas}
            title="Bật/Tắt giao diện Giáng sinh"
            className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold border inline-flex items-center gap-1 cursor-pointer ${
              christmasEnabled
                ? 'bg-amber-400/20 border-amber-300/40 text-amber-100'
                : 'bg-white/10 border-white/15 text-slate-300'
            }`}
          >
            <Snowflake className="w-3 h-3 text-amber-300" />
            {christmasEnabled ? 'Noel' : 'Tắt'}
          </button>
        </div>
      </header>

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-40 lg:hidden"
        />
      )}

      {/* Sidebar (Slide-out Drawer on Mobile, Sticky Sidebar on Desktop) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] lg:sticky lg:top-0 lg:h-screen lg:z-20 lg:translate-x-0 text-slate-100 flex flex-col shrink-0 overflow-y-auto shadow-2xl lg:shadow-xl transition-transform duration-300 ease-out ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        } ${
          christmasEnabled
            ? 'bg-gradient-to-b from-[#112c20] via-[#172822] to-[#3f0e13]'
            : 'bg-slate-950'
        }`}
      >
        {christmasEnabled && (
          <div className="pointer-events-none absolute -top-12 -right-12 w-40 h-40 rounded-full bg-amber-400/15 blur-2xl" />
        )}

        {/* Brand Header */}
        <div className="p-4 lg:p-5 border-b border-white/10 flex items-center justify-between gap-2 relative z-10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#9e232a] to-[#681217] border border-amber-300/45 shadow flex items-center justify-center font-extrabold text-amber-300 text-sm a25-float shrink-0">
              A25
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm text-white truncate flex items-center gap-1.5">
                A25 Google Maps
                {christmasEnabled && <span className="text-sm a25-swing">🎄</span>}
              </div>
              <div className="text-[10px] text-amber-200/90 truncate">Cổng đồng bộ sang A25 Hub</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Đóng menu"
            className="lg:hidden p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="p-3 flex-1 space-y-1.5 relative z-10">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl transition flex items-start gap-2.5 cursor-pointer group a25-jingle-hover ${
                  active
                    ? 'bg-gradient-to-r from-[#8b1e24] to-[#a9262d] text-white shadow-md shadow-black/25 ring-1 ring-amber-300/40'
                    : 'text-slate-200/90 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${active ? 'text-amber-300' : 'text-slate-400'}`} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.label}</div>
                  <div className={`text-[10px] truncate ${active ? 'text-amber-100/90' : 'text-slate-400'}`}>
                    {item.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        {/* Christmas Theme Toggle + User Profile */}
        <div className="p-3.5 border-t border-white/10 space-y-2.5 text-xs relative z-10">
          <button
            type="button"
            onClick={toggleChristmas}
            className={`w-full px-3 py-2 rounded-xl font-semibold inline-flex items-center justify-between text-[11px] transition cursor-pointer border ${
              christmasEnabled
                ? 'bg-amber-400/15 border-amber-300/35 text-amber-100 hover:bg-amber-400/25'
                : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Snowflake className="w-3.5 h-3.5 text-amber-300" />
              Giao diện Giáng sinh
            </span>
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                christmasEnabled ? 'bg-emerald-500/30 text-emerald-200' : 'bg-slate-700 text-slate-300'
              }`}
            >
              {christmasEnabled ? 'BẬT' : 'TẮT'}
            </span>
          </button>

          <div className="px-3 py-2.5 rounded-xl bg-black/25 border border-white/10">
            <div className="font-semibold text-white truncate">{session.user.fullName}</div>
            <div className="text-[10px] text-slate-300/80 truncate">{session.user.email}</div>
            <div className="text-[10px] text-amber-300 mt-1 truncate font-medium">
              {session.user.roles.map((r) => session.roleLabels[r] || r).join(', ')}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setPwdModalOpen(true);
              }}
              className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-100 font-semibold inline-flex items-center justify-center gap-1 text-[11px] transition cursor-pointer"
            >
              <Lock className="w-3 h-3" /> Đổi MK
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                handleLogout();
              }}
              className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-red-800/80 text-slate-100 font-semibold inline-flex items-center justify-center gap-1 text-[11px] transition cursor-pointer"
            >
              <LogOut className="w-3 h-3" /> Thoát
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {christmasEnabled && (
          <div className="bg-gradient-to-r from-[#123524] via-[#7c191f] to-[#123524] text-amber-100 shadow-sm">
            <ChristmasLightsGarland enabled={christmasEnabled} />
            <div className="px-3.5 sm:px-5 pb-2 -mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold tracking-wide leading-snug">
                <Sparkles className="w-3.5 h-3.5 text-amber-300 a25-swing shrink-0" />
                <span className="sm:hidden">Giáng sinh An lành 2026 • A25 Hotel</span>
                <span className="hidden sm:inline">
                  Chúc mừng Giáng sinh & Năm mới 2027 — Hệ thống đồng bộ đánh giá Chuỗi Khách sạn A25
                </span>
              </span>
              <button
                type="button"
                onClick={triggerSnowFlurry}
                className={`hidden sm:inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold items-center gap-1.5 border cursor-pointer a25-jingle-hover ${
                  snowBoosted
                    ? 'bg-amber-300/25 border-amber-200/60 text-white'
                    : 'bg-white/10 border-white/20 text-amber-100 hover:bg-white/20'
                }`}
              >
                <Snowflake className="w-3 h-3 text-sky-200" />
                {snowBoosted ? 'Tuyết dày: ĐANG BẬT ❄️' : 'Thả thêm tuyết rơi ❄️'}
              </button>
            </div>
          </div>
        )}

        <main key={activeTab} className="flex-1 p-3.5 sm:p-5 lg:p-7 pb-24 lg:pb-7 max-w-[1440px] w-full mx-auto a25-page-enter">
          {activeTab === 'overview' && (
            <OverviewPage
              userRoles={session.user.roles}
              onNavigate={(tab) => {
                if (tab === 'ops-logs:audit') {
                  setOpsInitialSubTab('audit');
                  selectTab('ops-logs');
                } else {
                  setOpsInitialSubTab('scheduler');
                  selectTab(tab as NavTab);
                }
              }}
              christmasEnabled={christmasEnabled}
            />
          )}
          {activeTab === 'google' && <GoogleConnectionsPage userRoles={session.user.roles} />}
          {activeTab === 'branches' && <BranchesMappingPage userRoles={session.user.roles} />}
          {activeTab === 'policy-hub' && <PolicyAndHubPage userRoles={session.user.roles} />}
          {activeTab === 'ops-logs' && (
            <OpsLogsUsersPage
              userRoles={session.user.roles}
              roleLabels={session.roleLabels}
              initialSubTab={opsInitialSubTab}
            />
          )}
        </main>
      </div>

      {/* Native-feel Mobile Sticky Bottom Tab Bar (< lg) */}
      <nav
        aria-label="Điều hướng nhanh di động"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-4px_20px_rgba(15,23,42,0.08)] grid grid-cols-5 px-1 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))]"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl transition cursor-pointer ${
                active ? 'text-[#8b1e24] font-bold bg-rose-50/80' : 'text-slate-500 font-medium'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#8b1e24]' : 'text-slate-400'}`} />
              <span className="text-[10px] leading-tight truncate max-w-full px-0.5">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Change Password Modal */}
      {pwdModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden border border-slate-200">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="font-bold text-sm text-slate-900">Đổi mật khẩu tài khoản</h3>
              <button type="button" onClick={() => setPwdModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mật khẩu hiện tại</label>
                <input
                  required
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/30"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mật khẩu mới (tối thiểu 6 ký tự)</label>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/30"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingPwd}
                  className="px-4 py-2 rounded-xl bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419] shadow-sm"
                >
                  {savingPwd ? 'Đang lưu...' : 'Cập nhật mật khẩu'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
