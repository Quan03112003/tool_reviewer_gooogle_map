import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, LogIn, Mail, ShieldCheck, Snowflake, Sparkles } from 'lucide-react';
import { apiFetch, setAuthToken, type AuthSessionPayload } from '../api';
import { notify } from '../components/ToastContainer';
import { ChristmasClickSparkles, ChristmasLightsGarland, ChristmasSnowfall } from '../components/ChristmasAtmosphere';

interface DemoAccountHint {
  email: string;
  fullName: string;
  roles: string[];
  roleLabels: string[];
}

interface Props {
  onLoginSuccess: (session: AuthSessionPayload) => void;
  christmasEnabled: boolean;
  onToggleChristmas: () => void;
}

export const LoginPage: React.FC<Props> = ({
  onLoginSuccess,
  christmasEnabled,
  onToggleChristmas,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountHint[]>([]);
  const [defaultPwdHint, setDefaultPwdHint] = useState('');

  useEffect(() => {
    apiFetch<{ accounts?: DemoAccountHint[]; defaultPasswordHint?: string }>('/api/auth/demo-accounts')
      .then((data) => {
        if (data?.accounts) {
          setDemoAccounts(data.accounts);
          setDefaultPwdHint(data.defaultPasswordHint || '');
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<AuthSessionPayload & { token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onLoginSuccess(res);
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg);
      notify.error('Đăng nhập thất bại', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`min-h-screen relative flex flex-col justify-between overflow-hidden ${
        christmasEnabled
          ? 'bg-[radial-gradient(ellipse_at_top,_#1d4431_0%,_#111c24_48%,_#24090c_100%)]'
          : 'bg-gradient-to-br from-slate-950 via-slate-900 to-rose-950'
      }`}
    >
      <ChristmasSnowfall enabled={christmasEnabled} darkBackdrop />
      <ChristmasClickSparkles enabled={christmasEnabled} />

      {/* Top Fairy Lights + Theme Toggle */}
      <div className="relative z-10 w-full">
        <ChristmasLightsGarland enabled={christmasEnabled} />
        <div className="max-w-5xl mx-auto px-4 pt-2 flex justify-end">
          <button
            type="button"
            onClick={onToggleChristmas}
            className="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-white/10 hover:bg-white/20 text-amber-100 border border-amber-200/30 backdrop-blur-md inline-flex items-center gap-1.5 transition"
          >
            <Snowflake className="w-3.5 h-3.5 text-amber-300" />
            {christmasEnabled ? 'Giáng sinh: Đang bật' : 'Bật giao diện Giáng sinh'}
          </button>
        </div>
      </div>

      {/* Main Login Card */}
      <div className="relative z-10 flex-1 flex items-center justify-center p-3 sm:p-5">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 bg-white/95 backdrop-blur-xl rounded-2xl sm:rounded-3xl shadow-[0_24px_80px_rgba(0,0,0,0.45)] overflow-hidden border border-amber-200/40">
          {/* Left Brand Panel */}
          <div
            className={`lg:col-span-5 text-white p-5 sm:p-8 flex flex-col justify-between space-y-3 sm:space-y-6 relative overflow-hidden ${
              christmasEnabled
                ? 'bg-gradient-to-br from-[#8b1e24] via-[#6e151a] to-[#123524]'
                : 'bg-gradient-to-br from-[#8b1e24] to-[#560f13]'
            }`}
          >
            {/* Subtle decorative glow */}
            <div className="pointer-events-none absolute -top-16 -right-16 w-48 h-48 rounded-full bg-amber-300/15 blur-2xl" />
            <div className="pointer-events-none absolute -bottom-16 -left-16 w-48 h-48 rounded-full bg-emerald-400/15 blur-2xl" />

            <div className="space-y-3 sm:space-y-4 relative z-10">
              {christmasEnabled && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-300/15 border border-amber-300/35 text-amber-200 text-[11px] font-semibold">
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  Mùa Giáng sinh An lành 2026 • A25 Hotel
                </div>
              )}

              <div className="inline-flex items-center gap-3">
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-amber-300/25 to-white/10 border border-amber-300/50 shadow-inner flex items-center justify-center font-extrabold text-amber-300 text-lg sm:text-xl tracking-tight shrink-0">
                  A25
                </div>
                <div>
                  <div className="font-bold text-lg sm:text-xl leading-tight tracking-tight">A25 Google Maps</div>
                  <div className="text-xs text-amber-200/90">Cổng đồng bộ đánh giá → A25 Hub</div>
                </div>
              </div>

              <p className="text-xs text-rose-50/90 leading-relaxed hidden sm:block">
                Hệ thống kết nối chính thức giúp tự động thu thập đánh giá khách hàng trên{' '}
                <strong>Google Maps của 67+ khách sạn A25</strong> và đồng bộ an toàn sang{' '}
                <strong>A25 Hotel Hub</strong>.
              </p>
            </div>

            <div className="hidden sm:block space-y-2.5 text-[11px] text-rose-100/85 border-t border-white/15 pt-4 relative z-10">
              <div className="flex items-center gap-1.5 font-semibold text-amber-200">
                <ShieldCheck className="w-4 h-4" /> Phân công rõ ràng giữa các phòng ban
              </div>
              <ul className="space-y-1.5 list-disc pl-4">
                <li>
                  <strong>Trung tâm CSKH:</strong> xem và phản hồi đánh giá trực tiếp trên{' '}
                  <code className="text-amber-200 font-mono">hub.a25hotels.vn</code>.
                </li>
                <li>
                  <strong>Vận hành / CNTT:</strong> đồng bộ danh sách cơ sở, kéo đánh giá và theo dõi đối soát Hub.
                </li>
                <li>
                  Mọi thao tác đều hiển thị thông báo <strong>Thành công / Thất bại</strong> tức thì.
                </li>
              </ul>
            </div>
          </div>

          {/* Right Login Form */}
          <div className="lg:col-span-7 p-5 sm:p-8 space-y-4 sm:space-y-5 bg-gradient-to-b from-white to-[#fdfbf7]">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Đăng nhập hệ thống đồng bộ A25
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                Nhập Email & Mật khẩu được Phòng CNTT cấp hoặc chọn nhanh tài khoản bên dưới
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email nội bộ A25</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin.it@a25hotels.vn"
                    className="w-full pl-10 pr-3 py-2.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/30 focus:border-[#8b1e24] transition"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Mật khẩu</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu..."
                    className="w-full pl-10 pr-10 py-2.5 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/30 focus:border-[#8b1e24] transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3.5 top-3 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#8b1e24] to-[#a9262d] hover:from-[#70161b] hover:to-[#8b1e24] text-white font-semibold shadow-md shadow-rose-900/20 disabled:opacity-50 inline-flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                {loading ? 'Đang xác thực...' : 'Đăng nhập hệ thống'}
              </button>
            </form>

            {demoAccounts.length > 0 && (
              <div className="pt-4 border-t border-slate-200/80 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#8b1e24]" /> Tài khoản khởi tạo (bấm để điền nhanh):
                  </span>
                  {defaultPwdHint && (
                    <span>
                      Mật khẩu mặc định:{' '}
                      <code className="font-mono bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded font-bold text-slate-800">
                        {defaultPwdHint}
                      </code>
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {demoAccounts.map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      onClick={() => {
                        setEmail(acc.email);
                        setPassword(defaultPwdHint);
                        setError(null);
                        notify.info('Đã điền thông tin tài khoản', acc.email);
                      }}
                      className="text-left p-2.5 rounded-xl border border-slate-200 bg-white hover:border-[#8b1e24] hover:shadow-sm hover:-translate-y-0.5 transition text-[11px] cursor-pointer"
                    >
                      <div className="font-semibold text-slate-800 truncate">{acc.fullName}</div>
                      <div className="text-slate-500 truncate mt-0.5">{acc.roleLabels.join(', ')}</div>
                      <div className="font-mono text-[10px] text-[#8b1e24] truncate mt-0.5">{acc.email}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Subtle footer */}
      <div className="relative z-10 text-center pb-4 text-[11px] text-slate-400">
        © 2026 Chuỗi Khách sạn A25 • Phòng Công nghệ Thông tin (PCNTT)
      </div>
    </div>
  );
};
