import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, LogIn, Mail, ShieldCheck } from 'lucide-react';
import { apiFetch, setAuthToken, type AuthSessionPayload } from '../api';
import { notify } from '../components/ToastContainer';

interface DemoAccountHint {
  email: string;
  fullName: string;
  roles: string[];
  roleLabels: string[];
}

interface Props {
  onLoginSuccess: (session: AuthSessionPayload) => void;
}

export const LoginPage: React.FC<Props> = ({ onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountHint[]>([]);
  const [defaultPwdHint, setDefaultPwdHint] = useState('');

  useEffect(() => {
    fetch('/api/auth/demo-accounts')
      .then((r) => (r.ok ? r.json() : null))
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
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
        {/* Left Brand Panel */}
        <div className="lg:col-span-5 bg-gradient-to-br from-[#8b1e24] to-[#560f13] text-white p-7 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2.5">
              <div className="w-11 h-11 rounded-xl bg-white/15 border border-amber-300/40 flex items-center justify-center font-extrabold text-amber-300 text-lg">
                A25
              </div>
              <div>
                <div className="font-bold text-lg leading-tight">A25 Google Maps</div>
                <div className="text-xs text-amber-200/90">Công cụ đồng bộ đánh giá sang A25 Hub</div>
              </div>
            </div>

            <p className="text-xs text-rose-100/90 leading-relaxed">
              Công cụ giúp tự động lấy đánh giá khách hàng trên <strong>Google Maps của 67+ khách sạn A25</strong> và chuyển thẳng sang{' '}
              <strong>A25 Hotel Hub</strong> — không cần nhân viên phải mở từng cơ sở để chép tay.
            </p>
          </div>

          <div className="space-y-2 text-[11px] text-rose-100/80 border-t border-white/15 pt-4">
            <div className="flex items-center gap-1.5 font-semibold text-amber-200">
              <ShieldCheck className="w-4 h-4" /> Phân công rõ ràng giữa các phòng ban
            </div>
            <ul className="space-y-1 list-disc pl-4">
              <li><strong>Trung tâm CSKH:</strong> vẫn xem và xử lý đánh giá như bình thường trên <code className="text-amber-200">hub.a25hotels.vn</code>.</li>
              <li><strong>Nhân sự vận hành / Phòng CNTT:</strong> đăng nhập trang này để cập nhật danh sách chi nhánh, bấm lấy đánh giá và theo dõi tình trạng gửi sang Hub.</li>
              <li>Mọi thao tác bấm nút đều có thông báo <strong>Thành công / Thất bại</strong> rõ ràng ở góc trên bên phải.</li>
            </ul>
          </div>
        </div>

        {/* Right Login Form */}
        <div className="lg:col-span-7 p-7 space-y-5">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Đăng nhập hệ thống đồng bộ A25</h1>
            <p className="text-xs text-slate-500 mt-1">
              Chọn nhanh tài khoản bên dưới (nếu dùng thử) hoặc nhập Email & Mật khẩu được Phòng CNTT cấp
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4 text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email nội bộ A25</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin.it@a25hotels.vn"
                  className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/30"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Mật khẩu</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu..."
                  className="w-full pl-9 pr-10 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#8b1e24]/30"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 rounded-lg bg-[#8b1e24] text-white font-semibold hover:bg-[#6c1419] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition"
            >
              <LogIn className="w-4 h-4" />
              {loading ? 'Đang xác thực...' : 'Đăng nhập'}
            </button>
          </form>

          {demoAccounts.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-semibold text-slate-700 flex items-center gap-1">
                  <KeyRound className="w-3.5 h-3.5 text-[#8b1e24]" /> Tài khoản PCNTT (bấm để điền nhanh):
                </span>
                {defaultPwdHint && (
                  <span>
                    Mật khẩu mặc định:{' '}
                    <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded font-bold text-slate-800">
                      {defaultPwdHint}
                    </code>
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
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
                    className="text-left p-2 rounded-lg border border-slate-200 hover:border-[#8b1e24] hover:bg-rose-50/40 transition text-[11px]"
                  >
                    <div className="font-semibold text-slate-800 truncate">{acc.fullName}</div>
                    <div className="text-slate-500 truncate">{acc.roleLabels.join(', ')}</div>
                    <div className="font-mono text-[10px] text-[#8b1e24] truncate">{acc.email}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
