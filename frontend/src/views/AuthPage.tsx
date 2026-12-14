'use client';

import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  Headphones,
  User,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  UserPlus,
  UserCheck,
  Zap,
  ShieldCheck,
  Clock,
  Smartphone,
} from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { toast } from '@/components/ui/Toast';
import { isMobileApp } from '@/lib/mobileBridge';
import {
  buildGoogleOAuthUrl,
  completeGoogleOAuthLogin,
  GOOGLE_CLIENT_ID,
  parseGoogleOAuthHash,
  startMobileGoogleOAuth,
} from '@/lib/googleOAuth';

export const AuthPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, register, guestLogin, isLoading } = useAuthStore();

  const [activeTab, setActiveTab] = useState<'login' | 'register'>(() =>
    location.pathname.includes('/register') ? 'register' : 'login'
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    // Trên app Android APK, bỏ qua script GSI popup để mở thẳng trình duyệt mặc định của máy (chọn tài khoản Google có sẵn)
    if (
      !isMobileApp() &&
      typeof document !== 'undefined' &&
      !(window as any).google?.accounts?.oauth2 &&
      !document.getElementById('google-gsi-client-script')
    ) {
      const script = document.createElement('script');
      script.id = 'google-gsi-client-script';
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    if (window.location.hash) {
      const parsed = parseGoogleOAuthHash(window.location.hash);
      if (parsed && !parsed.error) {
        handleGoogleSuccess({
          credential: parsed.idToken,
          accessToken: parsed.accessToken,
        });
        window.history.replaceState(null, '', window.location.pathname);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGoogleSuccess = async (payload: { credential?: string; accessToken?: string }) => {
    try {
      const { name } = await completeGoogleOAuthLogin(payload);
      toast.success(`Chào mừng ${name || 'bạn'} đến với WaveLink!`);
      navigate('/home');
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Đăng nhập Google thất bại');
    }
  };

  const handleGoogleCustomClick = () => {
    // Trong Mobile App WebView: mở Google Account Picker gốc của Android để chọn sẵn tài khoản trên máy
    if (isMobileApp()) {
      if (startMobileGoogleOAuth('login')) {
        toast.info('Đang mở bộ chọn tài khoản Google trên máy...');
        return;
      }
    }

    const google = (window as any).google;

    if (google?.accounts?.oauth2) {
      const tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: 'email profile openid',
        callback: (resp: { access_token?: string; error?: string }) => {
          if (resp.access_token) {
            handleGoogleSuccess({ accessToken: resp.access_token });
          } else if (resp.error) {
            toast.error('Đăng nhập Google bị hủy: ' + resp.error);
          }
        },
      });
      tokenClient.requestAccessToken({ prompt: 'select_account' });
      return;
    }

    const redirectUri = window.location.origin;
    const authUrl = buildGoogleOAuthUrl('login', false, redirectUri);

    const popup = window.open(authUrl, 'google_login_popup', 'width=520,height=650,left=200,top=100');
    if (!popup) {
      window.location.href = authUrl;
      return;
    }

    const checkPopup = setInterval(() => {
      try {
        if (!popup || popup.closed) {
          clearInterval(checkPopup);
          return;
        }
        if (popup.location.href.includes(redirectUri) && popup.location.hash) {
          const parsed = parseGoogleOAuthHash(popup.location.hash);
          clearInterval(checkPopup);
          popup.close();
          if (parsed && !parsed.error) {
            handleGoogleSuccess({
              credential: parsed.idToken,
              accessToken: parsed.accessToken,
            });
          }
        }
      } catch {
        // Cross-origin before redirect
      }
    }, 500);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      toast.error('Vui lòng nhập tài khoản và mật khẩu');
      return;
    }
    try {
      await login({ username: username.trim(), password });
      toast.success('Đăng nhập thành công!');
      navigate('/home');
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Đăng nhập thất bại');
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      toast.error('Vui lòng nhập tài khoản và mật khẩu');
      return;
    }
    try {
      await register({ username: username.trim(), password });
      toast.success('Đăng ký thành công!');
      navigate('/home');
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Đăng ký thất bại');
    }
  };

  const handleGuestLogin = async () => {
    try {
      await guestLogin();
      toast.info('Đã vào chế độ Khách Nghe Thử!');
      navigate('/home');
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Lỗi khi vào bằng tài khoản Khách');
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto px-4 md:px-6 py-6 md:py-12 min-h-[85vh] flex items-center justify-center fade-in-comic">
      <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Left Showcase Panel */}
        <div className="lg:col-span-5 flex flex-col items-center lg:items-start text-center lg:text-left gap-4">
          <div className="w-16 h-16 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-md">
            <Headphones className="w-8 h-8" strokeWidth={2.5} />
          </div>
          <div>
            <h1 className="font-comic font-black text-3xl uppercase tracking-tight text-[var(--ink-primary)]">
              WaveLink Audio
            </h1>
            <p className="text-xs sm:text-sm font-semibold text-[var(--ink-secondary)] mt-1.5 leading-relaxed max-w-sm">
              Nền tảng nghe sách nói, podcast và audio từ YouTube chạy ngầm khi tắt màn hình — mượt mà trên mọi thiết bị.
            </p>
          </div>

          <div className="hidden lg:flex flex-col gap-2.5 w-full pt-2">
            <div className="card-comic-sm p-3 bg-[var(--surface-card)] flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg border border-[#111113] bg-[#3A86FF] text-white flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <span className="text-xs font-bold text-[var(--ink-primary)]">
                Phát audio chạy ngầm & điều khiển màn hình khóa
              </span>
            </div>
            <div className="card-comic-sm p-3 bg-[var(--surface-card)] flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg border border-[#111113] bg-[#2A9D8F] text-white flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <span className="text-xs font-bold text-[var(--ink-primary)]">
                Tự động lưu mốc nghe 60s & hẹn giờ tắt thông minh
              </span>
            </div>
            <div className="card-comic-sm p-3 bg-[var(--surface-card)] flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg border border-[#111113] bg-[#8338EC] text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <span className="text-xs font-bold text-[var(--ink-primary)]">
                Đồng bộ đa thiết bị giữa Điện thoại, Tablet & Máy tính
              </span>
            </div>
          </div>
        </div>

        {/* Right Auth Card */}
        <div className="lg:col-span-7 w-full max-w-md mx-auto">
          <div className="card-comic p-5 sm:p-6 w-full flex flex-col gap-4">
            {/* Tabs */}
            <div className="grid grid-cols-2 gap-2 border-b-2 border-[var(--border-ink)] pb-3">
              <button
                type="button"
                onClick={() => setActiveTab('login')}
                className={`btn-comic text-xs py-2 font-black ${
                  activeTab === 'login' ? 'btn-comic-yellow' : ''
                }`}
              >
                Đăng Nhập
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('register')}
                className={`btn-comic text-xs py-2 font-black ${
                  activeTab === 'register' ? 'btn-comic-yellow' : ''
                }`}
              >
                Đăng Ký Mới
              </button>
            </div>

            {activeTab === 'login' ? (
              <form onSubmit={handleLoginSubmit} className="flex flex-col gap-3.5">
                <div className="flex flex-col gap-1.5">
                  <label
                    className="font-extrabold text-xs uppercase text-[var(--ink-primary)]"
                    htmlFor="login-username"
                  >
                    Tên đăng nhập / Email
                  </label>
                  <div className="relative flex items-center w-full">
                    <User className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] pointer-events-none z-10" />
                    <input
                      type="text"
                      id="login-username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="input-comic pl-9 pr-3 text-xs w-full"
                      placeholder="Nhập tài khoản"
                      required
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    className="font-extrabold text-xs uppercase text-[var(--ink-primary)]"
                    htmlFor="login-password"
                  >
                    Mật khẩu
                  </label>
                  <div className="relative flex items-center w-full">
                    <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] pointer-events-none z-10" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      id="login-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="input-comic pl-9 pr-10 text-xs w-full"
                      placeholder="••••••••"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] z-10 p-1 flex items-center justify-center cursor-pointer"
                      tabIndex={-1}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="btn-comic btn-comic-primary text-xs py-3 mt-1 font-black shadow-comic"
                >
                  {isLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <LogIn className="w-4 h-4" />
                  )}
                  <span>Đăng Nhập Ngay</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="flex flex-col gap-3.5">
                <div className="flex flex-col gap-1.5">
                  <label
                    className="font-extrabold text-xs uppercase text-[var(--ink-primary)]"
                    htmlFor="register-username"
                  >
                    Tên tài khoản mới
                  </label>
                  <div className="relative flex items-center w-full">
                    <UserPlus className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] pointer-events-none z-10" />
                    <input
                      type="text"
                      id="register-username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="input-comic pl-9 pr-3 text-xs w-full"
                      placeholder="Chọn tên độc giả"
                      required
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    className="font-extrabold text-xs uppercase text-[var(--ink-primary)]"
                    htmlFor="register-password"
                  >
                    Mật khẩu
                  </label>
                  <div className="relative flex items-center w-full">
                    <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] pointer-events-none z-10" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      id="register-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="input-comic pl-9 pr-10 text-xs w-full"
                      placeholder="Tạo mật khẩu"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] z-10 p-1 flex items-center justify-center cursor-pointer"
                      tabIndex={-1}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="btn-comic btn-comic-teal text-xs py-3 mt-1 font-black shadow-comic"
                >
                  {isLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <UserCheck className="w-4 h-4" />
                  )}
                  <span>Hoàn Tất Đăng Ký</span>
                </button>
              </form>
            )}

            {/* Divider */}
            <div className="relative flex items-center justify-center my-1">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t-2 border-dashed border-[var(--border-ink)]/40" />
              </div>
              <span className="relative bg-[var(--surface-card)] px-3 text-[11px] font-black uppercase text-[var(--ink-muted)]">
                HOẶC TIẾP TỤC VỚI
              </span>
            </div>

            <button
              onClick={handleGoogleCustomClick}
              type="button"
              disabled={isLoading}
              className="btn-comic text-xs py-2.5 font-extrabold shadow-comic"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                />
              </svg>
              <span>Đăng Nhập Bằng Google</span>
            </button>

            <button
              onClick={handleGuestLogin}
              type="button"
              disabled={isLoading}
              className="btn-comic btn-comic-yellow text-xs py-2.5 font-black shadow-comic"
            >
              <Zap className="w-4 h-4" strokeWidth={2.5} />
              <span>Nghe Thử</span>
            </button>

            <p className="text-[11px] font-semibold text-center text-[var(--ink-muted)] leading-relaxed pt-1">
              Khi tiếp tục, bạn đồng ý với{' '}
              <Link
                to="/policy"
                className="text-[#1D4ED8] dark:text-[#60A5FA] font-extrabold underline underline-offset-4 hover:opacity-80"
              >
                Chính sách Bảo mật &amp; Điều khoản Sử dụng
              </Link>{' '}
              của WaveLink Audio.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
