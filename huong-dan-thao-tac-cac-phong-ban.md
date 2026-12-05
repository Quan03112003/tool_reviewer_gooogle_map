# HƯỚNG DẪN THAO TÁC SỬ DỤNG CÔNG CỤ ĐỒNG BỘ GOOGLE MAPS → A25 HOTEL HUB
**(Tài liệu đào tạo & bàn giao dành cho các phòng ban — Không yêu cầu kiến thức công nghệ)**

---

## 1. Hiểu nhanh trong 30 giây: Ai dùng trang nào?

Để tránh nhân sự các phòng ban bị nhầm lẫn giữa 2 hệ thống, vui lòng nắm rõ quy tắc sau:

| Phòng ban / Vai trò | Trang web làm việc chính | Công việc cụ thể |
|---|---|---|
| **Trung tâm CSKH & Quản lý khách sạn** | **`https://hub.a25hotels.vn`** (A25 Hotel Hub quen thuộc) | Xem đánh giá khách hàng, phân loại, xử lý phản ánh và báo cáo như bình thường. **Không cần mở từng hồ sơ Google Maps để chép tay nữa.** |
| **Đầu mối CSKH / Kiểm toán (Chỉ xem & đối chiếu)** | **Công cụ đồng bộ A25** (tài khoản *Giám sát / Chỉ đọc*) | Vào kiểm tra xem hôm nay hệ thống đã lấy đánh giá đủ chưa, tải danh sách 67 cơ sở (Excel CSV) để rà soát đúng/sai. Không lo bấm nhầm làm hỏng dữ liệu. |
| **Nhân sự vận hành hằng ngày (Vận hành Connector)** | **Công cụ đồng bộ A25** (tài khoản *Vận hành*) | Cập nhật khi có khách sạn mới mở, bấm **Lấy đánh giá Google mới nhất**, bấm **Đẩy đánh giá sang A25 Hub**, bấm **Thử lại** nếu có lượt gửi lỗi. |
| **Phòng CNTT (Quản trị hệ thống)** | **Công cụ đồng bộ A25** (tài khoản *Quản trị hệ thống*) | Kết nối Gmail quản lý Google Maps, cài đặt kỹ thuật (Google Cloud / A25 Hub / Quy định Google), cấp & khóa tài khoản cho nhân sự các phòng ban. |

> **Lưu ý về thông báo:** Mọi thao tác bấm nút trên công cụ đều hiển thị **ô thông báo nổi ở góc trên bên phải màn hình**:
> - **Màu xanh lá (THÀNH CÔNG):** Hệ thống đã làm xong, có ghi rõ số lượng.
> - **Màu vàng (CẢNH BÁO):** Cần chú ý (ví dụ: gửi thành công một phần, hoặc phiên đăng nhập hết hạn).
> - **Màu đỏ (THẤT BẠI):** Có lỗi xảy ra và ghi rõ lý do để xử lý theo Mục 6 bên dưới.

---

## 2. Hướng dẫn đăng nhập & Đổi mật khẩu lần đầu

1. Mở trình duyệt Chrome / Edge và truy cập địa chỉ công cụ do Phòng CNTT cung cấp (máy thử nghiệm nội bộ: `http://localhost:5173`).
2. Nhập **Email công việc** và **Mật khẩu** được Phòng CNTT cấp rồi bấm **Đăng nhập**.
   - *Tài khoản khởi tạo mặc định (mật khẩu `A25@123456`):*
     - Quản trị CNTT: `admin.it@a25hotels.vn`
     - Vận hành hằng ngày: `operator.pcntt@a25hotels.vn`
     - Kiểm toán / CSKH đối chiếu (chỉ đọc): `auditor.a25@a25hotels.vn`
3. **Đổi mật khẩu ngay lần đầu đăng nhập:**
   - Nhìn xuống góc dưới cùng bên trái thanh menu, bấm nút **Đổi MK**.
   - Nhập mật khẩu hiện tại, nhập mật khẩu mới (tối thiểu 6 ký tự) rồi bấm **Cập nhật mật khẩu**.
   - Khi thấy thông báo xanh *"Đổi mật khẩu thành công"* là hoàn tất.
4. Khi nghỉ hoặc rời máy tính, bấm nút **Thoát** ở góc dưới bên trái để đăng xuất an toàn.

---

## 3. Quy trình thao tác HẰNG NGÀY (Chỉ 3 bước — Dành cho nhân sự Vận hành)

Khi hệ thống đã được Phòng CNTT bật **Hẹn giờ chạy tự động**, công cụ sẽ tự chạy ngầm mà không cần bấm tay. Tuy nhiên, bất cứ lúc nào cần lấy gấp đánh giá mới hoặc kiểm tra buổi sáng, anh/chị chỉ cần làm đúng **3 bước**:

### Bước 1: Kiểm tra tình trạng chung tại `1. Trang chủ & Thao tác nhanh`
- Nhìn 4 ô số liệu ở giữa màn hình:
  - **Cơ sở dữ liệu:** phải báo xanh **ĐANG KẾT NỐI**.
  - Nếu thấy **khung cảnh báo màu đỏ** ở giữa màn hình → đọc dòng thông báo lỗi (hoặc báo Phòng CNTT), sau khi xử lý xong bấm nút **Đã xử lý**.

### Bước 2: Lấy đánh giá mới nhất từ Google Maps
- Tại góc trên bên phải của **Trang chủ**, bấm nút màu đỏ **`Lấy đánh giá Google mới nhất`**.
- Đợi vài giây đến khi hiện thông báo xanh ở góc phải (ghi rõ: *bao nhiêu địa điểm đã kéo, bao nhiêu đánh giá mới, bao nhiêu đánh giá khách vừa sửa*).
- *(Trường hợp chỉ muốn lấy riêng cho 1 khách sạn)*: vào mục **`3. Danh sách chi nhánh A25`**, gõ tên cơ sở vào ô tìm kiếm rồi bấm nút đỏ **`Lấy ĐG`** ở cuối dòng khách sạn đó.

### Bước 3: Kiểm tra & Đẩy dữ liệu sang A25 Hotel Hub
- Chuyển sang mục **`4. Gửi A25 Hub & Quy định`**.
- Bấm nút màu xanh lá **`Đẩy đánh giá sang Hub`**.
- Kiểm tra bảng **Nhật ký đối soát & gửi lại A25 Hub** ngay bên dưới:
  - Cột **Trạng thái** hiện xanh **`SUCCESS`** → Đã gửi đủ sang `hub.a25hotels.vn`, CSKH có thể xem ngay trên Hub.
  - Nếu hiện vàng **`PARTIAL`** (gửi thiếu vài đánh giá) hoặc đỏ **`FAILED`** (Hub đang bảo trì/mất mạng) → đợi 1–2 phút rồi bấm nút màu cam **`Thử lại`** ngay trên dòng đó (hệ thống chỉ gửi lại đúng phần bị lỗi, **không bao giờ tạo trùng đánh giá**).
  - *(Phương án dự phòng PA3 nếu Hub tạm chưa mở cổng tự động)*: bấm nút **`Xuất PA3 (CSV)`** để tải file Excel (CSV) chuẩn chuyển cho đầu mối nhập lên Hub.

---

## 4. Hướng dẫn quản lý 67+ chi nhánh (Khi có khách sạn mới hoặc CSKH rà soát)

Vào mục **`3. Danh sách chi nhánh A25`**:

### 4.1. Cập nhật tự động chi nhánh mới từ A25 Hub
1. Bấm nút màu xanh dương **`Lấy DS từ A25 Hub`**.
2. Bấm **`Kéo từ Hub API`** (hệ thống tự động đối chiếu, chỉ thêm cơ sở mới mở, bỏ qua mã `OTHER`, không tạo trùng).
3. Nếu mạng nội bộ không gọi trực tiếp được, có thể dán nội dung JSON từ Hub vào khung *Cách 2* rồi bấm **`Nhập từ JSON Hub`**.

### 4.2. Xuất file Excel (CSV) gửi Trung tâm CSKH rà soát 67 cơ sở
1. Bấm nút **`Tải danh sách (CSV)`**.
2. Mở tệp `a25-branch-mapping-67.csv` bằng Microsoft Excel (file đã hỗ trợ sẵn tiếng Việt UTF-8 không lỗi font).
3. CSKH kiểm tra lại tên cơ sở, địa chỉ, tọa độ và mã chi nhánh. Nếu có chỉnh sửa, lưu lại file `.csv` và gửi lại người vận hành bấm nút **`Nạp từ file CSV`** để cập nhật hàng loạt chỉ trong 1 lần bấm.

### 4.3. Kiểm tra 1 khách sạn có bị Google khóa quyền hay hết hạn mức (Quota) không
- Tại dòng của khách sạn cần kiểm tra, bấm nút xanh **`Kiểm tra`**.
- Nếu hiện thông báo xanh **ĐẠT** → hồ sơ Google Maps đang kết nối tốt.
- Nếu hiện lỗi **QUOTA_ZERO_OR_EXCEEDED (429)** hoặc **AUTH_ERROR (401/403)** → chụp ảnh thông báo gửi Phòng CNTT để gia hạn quyền Google.

---

## 5. Hướng dẫn dành riêng cho Phòng CNTT (Cài đặt ban đầu & Bảo mật)

> Các phần cấu hình kỹ thuật sâu đã được **thu gọn trong khung *"Cài đặt kỹ thuật nâng cao (Dành riêng cho Phòng CNTT)"*** để nhân sự các phòng ban khác không bị rối mắt hay bấm nhầm.

1. **Kết nối Google Maps (Mục `2. Tài khoản Google Maps`):**
   - Mở khung *Cài đặt kỹ thuật kết nối Google Cloud*, nhập `Client ID`, `Client Secret`, `Redirect URI`, chọn chế độ `REAL` và bấm **Lưu**.
   - Nếu 67 khách sạn đang nằm ở nhiều Gmail khác nhau (VD: cụm Hà Nội, cụm TP.HCM, cụm tỉnh): nhập nhãn cụm rồi bấm **`Kết nối thêm tài khoản Google (OAuth 2.0)`** cho từng Gmail — **tuyệt đối không yêu cầu chia sẻ mật khẩu giữa các chi nhánh**.
   - Sau khi kết nối xong, bấm **`Quét địa điểm`** trên từng dòng tài khoản để lấy danh sách Location ID.
2. **Quy định lưu trữ của Google (Mục `4. Gửi A25 Hub & Quy định`):**
   - **Mặc định toàn bộ 5 ô chọn đều TẮT** (`Lưu dài hạn`, `Raw JSON`, `Lịch sử sửa đổi`, `AI phân tích`, `Thống kê lịch sử F06`), dữ liệu đệm chỉ giữ tối đa **30 ngày** và tự động xóa khi hết hạn.
   - **Chỉ được bật** các ô này sau khi nhận được **văn bản xác nhận chính thức của Google** (điền mã công văn/Case ID vào ô *Mã văn bản xác nhận của Google* rồi bấm **Lưu Chính sách**).
3. **Bật hẹn giờ chạy tự động (Mục `5. Lịch tự động & Tài khoản` → Tab `1. Hẹn giờ chạy tự động`):**
   - Tích chọn **Bật tự động chạy theo chu kỳ**, đặt chu kỳ (khuyến nghị `60` phút), tích chọn **Tự động dọn dữ liệu hết hạn TTL** rồi bấm **Lưu cấu hình Cron**.
4. **Cấp / Khóa tài khoản nhân sự (Mục `5. Lịch tự động & Tài khoản` → Tab `4. Quản lý tài khoản`):**
   - Điền Email, Họ tên, chọn đúng 1 trong 3 vai trò (`Quản trị hệ thống`, `Vận hành`, `Giám sát chỉ đọc`) và mật khẩu khởi tạo → bấm **Tạo tài khoản**.
   - Khi nhân sự nghỉ việc/chuyển bộ phận → bấm nút **Khóa** ngay trên dòng nhân sự đó (hệ thống tự động chặn đăng nhập tức thì).

---

## 6. Bảng xử lý nhanh khi gặp thông báo lỗi (Dành cho mọi phòng ban)

| Tình huống / Thông báo gặp phải | Nguyên nhân | Cách xử lý ngay |
|---|---|---|
| Thông báo vàng: **"Phiên đăng nhập đã hết hạn"** | Để máy quá lâu hoặc tài khoản vừa đăng xuất. | Đăng nhập lại bằng Email & Mật khẩu. |
| Thông báo đỏ: **"Bạn không có quyền thực hiện thao tác này (403)"** | Tài khoản đang ở quyền *Giám sát (Chỉ đọc)* hoặc *Vận hành* nhưng bấm vào mục cài đặt riêng của Phòng CNTT. | Liên hệ Phòng CNTT nếu cần cấp thêm quyền. |
| Bấm *Lấy đánh giá* báo lỗi **401 / 403 (AUTH_ERROR)** | Gmail quản lý Google Maps của chi nhánh vừa đổi mật khẩu hoặc hết hạn ủy quyền. | Báo Phòng CNTT vào mục `2. Tài khoản Google Maps` bấm kết nối lại Gmail đó. |
| Bấm *Kiểm tra* báo **429 / QUOTA_ZERO_OR_EXCEEDED** | Google chưa duyệt Basic API Access (`0 QPM`) hoặc đang bị giới hạn lượt gọi tạm thời. | Đợi 5 phút thử lại; nếu bị liên tục thì báo Phòng CNTT kiểm tra trạng thái duyệt Basic API Access trên Google Cloud. |
| Bấm *Đẩy đánh giá sang Hub* báo **PARTIAL** hoặc **FAILED** | Mạng chập chờn hoặc máy chủ `api-hub.a25hotels.vn` tạm bận. | Đợi 1–2 phút rồi bấm nút **`Thử lại`** ngay trên dòng lỗi đó trong bảng đối soát (Mục 4). Nếu cần gấp, bấm **`Xuất PA3 (CSV)`**. |
| Bấm bật *Lưu trữ dài hạn* báo lỗi không cho lưu | Chính sách bảo mật yêu cầu bắt buộc có mã văn bản Google duyệt. | Chỉ bật khi đã có phản hồi bằng văn bản của Google và đã điền mã xác nhận vào ô *Approval Ref*. |
