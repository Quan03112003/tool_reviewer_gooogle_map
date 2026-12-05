import React, { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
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

  // Change password modal
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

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
      notify.success('Đổi mật khẩu thành công', 'Mật khẩu mới đã được mã hóa lưu vào PostgreSQL.');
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
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-300 text-sm">
        <ToastContainer />
        Đang khởi động A25 GBP Connector...
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <ToastContainer />
        <LoginPage
          onLoginSuccess={(s) => {
            setSession(s);
            notify.success('Đăng nhập thành công', `Xin chào ${s.user.fullName}`);
          }}
        />
      </>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; desc: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: '1. Trang chủ & Thao tác nhanh', desc: 'Tình trạng & hướng dẫn 3 bước', icon: Activity },
    { id: 'google', label: '2. Tài khoản Google Maps', desc: 'Kết nối Gmail quản lý cơ sở', icon: KeyRound },
    { id: 'branches', label: '3. Danh sách chi nhánh A25', desc: 'Gắn mã Hub & hồ sơ Maps', icon: Building2 },
    { id: 'policy-hub', label: '4. Gửi A25 Hub & Quy định', desc: 'Đẩy dữ liệu & đối chiếu lỗi', icon: ShieldCheck },
    { id: 'ops-logs', label: '5. Lịch tự động & Tài khoản', desc: 'Hẹn giờ, lịch sử & phân quyền', icon: Terminal },
  ];

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col lg:flex-row">
      <ToastContainer />

      {/* Sidebar */}
      <aside className="lg:w-64 bg-slate-950 text-slate-200 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-800 flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#8b1e24] border border-amber-300/30 flex items-center justify-center font-extrabold text-amber-300 text-sm">
            A25
          </div>
          <div className="min-w-0">
            <div className="font-bold text-sm text-white truncate">A25 Google Maps</div>
            <div className="text-[10px] text-amber-300/90 truncate">Cổng đồng bộ sang A25 Hub</div>
          </div>
        </div>

        <nav className="p-2.5 flex-1 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full text-left px-3 py-2.5 rounded-lg transition flex items-start gap-2.5 ${
                  active
                    ? 'bg-[#8b1e24] text-white shadow'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.label}</div>
                  <div className={`text-[10px] truncate ${active ? 'text-amber-200/90' : 'text-slate-400'}`}>
                    {item.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-800 space-y-2 text-xs">
          <div className="px-2 py-1.5 rounded-lg bg-slate-900">
            <div className="font-semibold text-white truncate">{session.user.fullName}</div>
            <div className="text-[10px] text-slate-400 truncate">{session.user.email}</div>
            <div className="text-[10px] text-amber-300 mt-0.5 truncate">
              {session.user.roles.map((r) => session.roleLabels[r] || r).join(', ')}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setPwdModalOpen(true)}
              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold inline-flex items-center justify-center gap-1 text-[11px]"
            >
              <Lock className="w-3 h-3" /> Đổi MK
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-red-900/70 text-slate-200 font-semibold inline-flex items-center justify-center gap-1 text-[11px]"
            >
              <LogOut className="w-3 h-3" /> Thoát
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-5 lg:p-6 max-w-[1440px] w-full mx-auto">
        {activeTab === 'overview' && (
          <OverviewPage
            userRoles={session.user.roles}
            onNavigate={(tab) => setActiveTab(tab as NavTab)}
          />
        )}
        {activeTab === 'google' && <GoogleConnectionsPage userRoles={session.user.roles} />}
        {activeTab === 'branches' && <BranchesMappingPage userRoles={session.user.roles} />}
        {activeTab === 'policy-hub' && <PolicyAndHubPage userRoles={session.user.roles} />}
        {activeTab === 'ops-logs' && (
          <OpsLogsUsersPage userRoles={session.user.roles} roleLabels={session.roleLabels} />
        )}
      </main>

      {/* Change Password Modal */}
      {pwdModalOpen && (
        <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900">Đổi mật khẩu tài khoản PCNTT</h3>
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
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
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
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingPwd}
                  className="px-4 py-2 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419]"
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
