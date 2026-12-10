// ==============================================================================
// WaveLink Audio App - Runtime Environment Configuration (Hosting Production)
// ------------------------------------------------------------------------------
// File này được tải độc lập tại Runtime trên Web Hosting zHost.
// Khi cần đổi domain Backend trên Home Server, chỉ cần sửa URL Cloudflare Named Tunnel
// ở dòng bên dưới mà KHÔNG CẦN BUILD LẠI TOÀN BỘ MÃ NGUỒN FRONTEND.
// ==============================================================================
window.__ENV__ = {
  // Đường dẫn Cloudflare Named Tunnel cố định trỏ về Backend Home Server
  VITE_API_BASE_URL: "https://api-wavelink.stephen.id.vn/api/v1",
  // Đường dẫn Stream Proxy riêng (để trống nếu dùng cùng origin với VITE_API_BASE_URL)
  STREAM_BASE_URL: "",
  // Chế độ phát mặc định: "stream" (Direct Audio Stream Proxy + HTML5 <audio>) hoặc "youtube" (IFrame fallback)
  AUDIO_ENGINE: "stream",
  APP_ENV: "production"
};
