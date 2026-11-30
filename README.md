<p align="center">
  <img src="./frontend/public/wavelink-icon.png" alt="WaveLink Audio Logo" width="112" height="112" />
</p>

<h1 align="center">WaveLink Audio</h1>

<p align="center">
  Ứng dụng Web và PWA chuyên biệt cho trải nghiệm nghe truyện audio, sách nói và podcast YouTube dài tập chạy nền khi tắt màn hình.
</p>

<p align="center">
  <a href="./LICENSE">Giấy phép MIT công khai</a>
</p>

---

## Mục Lục

1. [Tổng Quan Trải Nghiệm Người Dùng](#1-tổng-quan-trải-nghiệm-người-dùng)
2. [Chức Năng Dành Cho Người Nghe](#2-chức-năng-dành-cho-người-nghe)
3. [Trải Nghiệm Ứng Dụng Cài Đặt PWA](#3-trải-nghiệm-ứng-dụng-cài-đặt-pwa)
4. [Quản Trị & Vận Hành Nội Dung](#4-quản-trị--vận-hành-nội-dung)
5. [Kiến Trúc Kỹ Thuật & Cài Đặt Nhanh](#5-kiến-trúc-kỹ-thuật--cài-đặt-nhanh)
6. [Chứng Chỉ & Giấy Phép MIT](#6-chứng-chỉ--giấy-phép-mit)

---

## 1. Tổng Quan Trải Nghiệm Người Dùng

**WaveLink Audio** được thiết kế cho người thích nghe truyện dài tập, sách nói và podcast từ YouTube một cách liền mạch trên điện thoại, máy tính bảng và máy tính:

- **Nghe xuyên suốt khi tắt màn hình:** Hỗ trợ phát âm thanh chạy nền trên trình duyệt di động và PWA đã cài đặt, điều khiển trực tiếp từ màn hình khóa (phát, tạm dừng, chuyển tập, tua tiến/lùi) qua chuẩn Media Session.
- **Không lo mất đoạn đang nghe dở:** Hệ thống lưu tự động đúng **tập đang nghe** và **giây hiện tại** vào tài khoản lẫn bộ nhớ cục bộ của thiết bị. Khi mở lại ứng dụng, Hero trang chủ, mục Vừa Cày Gần Đây và trang chi tiết Player luôn hiển thị khớp với nhau.
- **Tối ưu cho nội dung dài hàng chục giờ:** Một video dài có thể chia thành nhiều tập độc lập (`Tập 1`, `Tập 2`, ...) để người nghe dễ chọn tập, tìm kiếm tập nhanh và theo dõi phần trăm hoàn thành.

---

## 2. Chức Năng Dành Cho Người Nghe

### Khám phá & Nghe tiếp trên Trang chủ (`/home`)

- **Slider Nổi Bật (Hero Carousel):** Hỗ trợ vuốt ngang trên màn hình cảm ứng hoặc kéo chuột trên desktop để chuyển qua lại giữa các truyện nổi bật; đồng bộ chính xác tập và mốc thời gian gần nhất để bấm **Cày Tiếp** hoặc **Nghe Ngay** với một lần chạm.
- **Mới cập nhật & Phổ biến:** Hiển thị 35 truyện mỗi lượt (nút Xem thêm trên desktop và tự tải thêm khi cuộn ngang trên di động), lọc nhanh theo thể loại và tab sắp xếp.
- **Bộ truyện nhiều phần & Cày dài tập:** Tự động gom nhóm các bộ truyện nhiều phần liên quan và làm nổi bật các nội dung có thời lượng dài (từ 4 giờ trở lên).
- **Vừa Cày Gần Đây:** Hiển thị mặc định 6 truyện vừa nghe gần nhất kèm nút **Xem tất cả** để mở rộng toàn bộ danh sách lịch sử ngay trên trang chủ.
- **Toàn bộ thẻ truyện đều bấm được:** Chạm vào ảnh bìa, tiêu đề hoặc vùng nội dung của thẻ để mở trang chi tiết; các nút hành động độc lập (phát nhanh, yêu thích) vẫn hoạt động riêng biệt.

### Thư viện & Tìm kiếm (`/library`)

- Tìm kiếm theo tên truyện, tên tác giả, thể loại hoặc từ khóa (tag).
- Lọc nhanh danh sách truyện yêu thích, nội dung theo thể loại hoặc độ dài.
- Lưu trạng thái lọc và vị trí cuộn để quay lại thuận tiện sau khi xem trang chi tiết.

### Trình phát chi tiết & Danh sách tập (`/player/:id`)

- **Ảnh bìa đầy đủ & điều khiển một chạm:** Hiển thị trọn vẹn chiều cao ảnh bìa không cắt góc; nút phát/tạm dừng phản hồi ngay lập tức cả khi chuyển giữa nhiều truyện khác nhau.
- **Mốc nghe gần nhất tách biệt:** Nằm thành một khối rõ ràng hiển thị thời gian, số tập và tỷ lệ phần trăm hoàn thành (`%`), kèm nút **Nghe tiếp** khôi phục đúng vị trí đang nghe.
- **Danh sách tập gọn gàng:** Đánh số đơn giản (`Tập 1`, `Tập 2`, ...), hiển thị thanh tiến độ dưới từng tập, hỗ trợ tìm kiếm số tập/tên tập và phân trang mượt mà.
- **Công cụ hỗ trợ nghe sâu:**
  - Chọn tốc độ phát (`0.75x`, `1x`, `1.25x`, `1.5x`, `2x`...) và ghi nhớ riêng theo tài khoản.
  - Tua nhanh `-10s` / `+10s` và nút **Khóa thanh tua** chống chạm nhầm khi bỏ điện thoại trong túi.
  - **Hẹn giờ tắt nhạc** theo số phút tùy chọn hoặc tự động dừng khi **hết tập hiện tại** (hiển thị thời gian thực ước tính theo tốc độ phát).
  - **Đồng bộ YouTube hai chiều:** Mở video gốc tại đúng mốc thời gian hiện tại, hoặc dán thời gian từ YouTube (`HH:MM:SS`) để app nhảy tới đúng tập và đúng giây tương ứng.
- **Mini Player:** Thanh phát thu gọn luôn bám ở cạnh dưới khi duyệt các trang khác để điều khiển nhanh hoặc mở lại trang chi tiết.

### Nhập liên kết YouTube (`/upload`)

- Dán đường dẫn video YouTube để hệ thống tự động đọc tiêu đề, mô tả, ảnh bìa, thời lượng và tự gợi ý thể loại/tag.
- Hỗ trợ tự động chia nhỏ thành nhiều tập hoặc giữ nguyên theo nhu cầu nghe cá nhân và cộng đồng (theo hạn mức cấu hình của hệ thống).

### Cộng đồng độc giả (`/community`)

Giao diện một cột tập trung trực tiếp vào 3 tab chính:

1. **Phòng Chat:** Trao đổi thời gian thực qua WebSocket, hiển thị số người đang trực tuyến, hỗ trợ đính kèm thẻ truyện từ trang Player để rủ mọi người cùng nghe.
2. **Top 10 Giờ Nghe:** Bảng xếp hạng các độc giả có tổng thời lượng nghe cao nhất cùng truyện đang cày.
3. **Bảng Vàng VIP:** Vinh danh các thành viên VIP đang đồng hành và đóng góp cho hệ thống.

### Thông báo, Tài khoản & Hội viên VIP

- **Thông báo (`/notifications`):** Hộp thư thời gian thực phân loại theo `Audio mới`, `VIP`, `Hệ thống`, kèm tùy chọn bật thông báo đẩy của trình duyệt.
- **Hồ sơ cá nhân (`/profile`) & Xác thực (`/auth`):** Xem tổng giờ nghe, lịch sử đầy đủ và giữ tách biệt dữ liệu tiến độ giữa các tài khoản (hỗ trợ cả chế độ Khách nghe thử trước khi đăng nhập). Khi mất mạng hoặc máy chủ lỗi tạm thời, phiên đăng nhập và tiến độ vẫn được giữ nguyên.
- **Cài đặt (`/settings`):** Chuyển đổi giao diện Sáng / Tối / Theo hệ thống và quản lý quyền nhận từng loại thông báo.
- **Hội viên VIP (`/membership`):** Đăng ký gói VIP (30 ngày, 90 ngày, 365 ngày) qua PayOS / VietQR để mở khóa nội dung VIP, đồng thời hỗ trợ gửi yêu cầu xử lý đơn hàng khi cần.

---

## 3. Trải Nghiệm Ứng Dụng Cài Đặt PWA

WaveLink hỗ trợ đầy đủ **Progressive Web App (PWA)** để người dùng thêm vào màn hình chính từ Chrome (Android/Desktop) hoặc Safari (iOS):

- **Nhận diện thương hiệu thống nhất:** Sử dụng biểu tượng Vector độc bản cùng icon `any` / `maskable` có vùng an toàn 20% giúp icon trên màn hình chính hiển thị sắc nét, không bị cắt góc.
- **Màn hình khởi động Vector:** Khi mở ứng dụng từ biểu tượng PWA ở chế độ `standalone`, WaveLink chạy hoạt ảnh logo Vector SVG trực tiếp trước khi chuyển mượt vào nội dung chính.
- **Bền bỉ khi mạng chập chờn:** Cache shell và tài nguyên tĩnh qua Service Worker (`/sw.js`), tự động đưa các mốc tiến độ chưa gửi được vào hàng đợi Offline Queue và đồng bộ lại khi có kết nối.

---

## 4. Quản Trị & Vận Hành Nội Dung

Khu vực `/admin/*` cung cấp 11 phân hệ quản lý tối ưu cho cả màn hình điện thoại và máy tính:

- **Tổng quan (`/admin`):** Thống kê người dùng, audio, đơn hàng và doanh thu theo biểu đồ.
- **Tài khoản (`/admin/users`):** Tìm kiếm, phân quyền, cấp/thu hồi VIP, khóa tài khoản và gửi thông báo riêng.
- **Audio & Tập (`/admin/audios`, `/admin/episodes`):** Nhập hàng loạt, kiểm tra trạng thái luồng phát, sửa metadata và bật/tắt VIP theo từng tập.
- **Thể loại & Tag (`/admin/categories`):** Quản lý, ẩn/hiện và gộp thể loại/tag trùng lặp.
- **Đơn hàng & Gói VIP (`/admin/orders`, `/admin/vip`):** Theo dõi giao dịch PayOS/VietQR và gia hạn VIP thủ công.
- **Cộng đồng, Ticket, Thông báo & Hệ thống (`/admin/community`, `/admin/tickets`, `/admin/notify`, `/admin/system`):** Kiểm duyệt phòng chat, xử lý ticket hoàn tiền/hỗ trợ, phát thông báo diện rộng, cấu hình hệ thống (`SiteConfig`) và xem nhật ký thao tác (`AdminAuditLog`).

---

## 5. Kiến Trúc Kỹ Thuật & Cài Đặt Nhanh

| Thành phần | Công nghệ chính |
| :--- | :--- |
| Frontend Web / PWA | React 18, Vite 6, TypeScript, Tailwind CSS, React Router v6, TanStack Query, Zustand, Service Worker |
| Backend API & Stream Proxy | Go 1.26.0, Gin, GORM, JWT, Gorilla WebSocket, HTTP Range Stream Proxy |
| Cơ sở dữ liệu | SQLite (mặc định phát triển local) hoặc MySQL (triển khai thực tế) |
| Ứng dụng Android (tùy chọn) | React Native Android Shell trong thư mục `mobile/` |
| Thanh toán | PayOS API & VietQR |

### Chạy trên máy cá nhân (Local Development)

1. Tạo file biến môi trường từ mẫu:
   ```bash
   cp env.dev.example env.dev
   ```
2. Khởi chạy Backend API (lắng nghe tại `http://localhost:8080`):
   ```bash
   cd backend
   go run ./cmd/api
   ```
3. Khởi chạy Frontend Vite (truy cập tại `http://localhost:5173`):
   ```bash
   cd frontend
   npm install
   npm run dev:vite
   ```

### Chạy bằng Docker Compose

```bash
# Môi trường phát triển local
docker compose --env-file env.dev up -d

# Môi trường VPS (Backend API + MySQL)
docker compose --env-file env.vps up -d

# Fullstack trên VPS (Frontend Nginx + Backend API + MySQL)
docker compose --env-file env.vps --profile fullstack up -d
```

### Kiểm thử

```bash
# Backend Go
cd backend
go test ./...

# Frontend TypeScript, Vitest & Build
cd frontend
npx tsc --noEmit
npm test
npm run build:vite
```

---

## 6. Chứng Chỉ & Giấy Phép MIT

Dự án này được phát hành công khai dưới giấy phép **MIT License** (Public Open Source).

Bạn được phép tự do sử dụng, sao chép, chỉnh sửa, hợp nhất, xuất bản, phân phối hoặc sử dụng cho mục đích cá nhân và thương mại với điều kiện giữ lại thông báo bản quyền và nội dung giấy phép trong các bản sao phân phối.

Xem toàn văn chứng chỉ tại tệp [LICENSE](./LICENSE).
