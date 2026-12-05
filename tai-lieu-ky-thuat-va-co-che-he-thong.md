# TÀI LIỆU PHÂN TÍCH KIẾN TRÚC & CƠ CHẾ HOẠT ĐỘNG HỆ THỐNG
**(Tài liệu kỹ thuật nội bộ dành cho Kỹ sư/Người phát triển trực tiếp vận hành & bảo trì A25 GBP Connector)**

---

## 1. Bức tranh tổng thể: Hệ thống này là gì và chạy như thế nào?

Hệ thống **A25 GBP Connector** là một ứng dụng **Full-stack TypeScript (Node.js + Express + React + Vite + PostgreSQL 16)** đóng vai trò **cầu nối kỹ thuật 2 đầu API**:

```
┌────────────────────────────────────────────────────────────────────────────┐
│  TRÌNH DUYỆT (React + Vite — http://localhost:5173)                        │
│  • Chỉ gửi request /api/* qua Vite Proxy sang cổng 4000                    │
│  • Gắn Bearer Token đăng nhập nội bộ (localStorage)                        │
│  • Tuyệt đối KHÔNG chứa Google Client Secret, Refresh Token hay Hub Token  │
└───────────────────────────────────┬────────────────────────────────────────┘
                                    │ HTTP JSON (Vite proxy /api -> :4000)
                                    ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  BACKEND API (Node.js + Express — http://localhost:4000)                   │
│  • server/index.ts        : Toàn bộ REST API + Middleware xác thực & RBAC  │
│  • server/services/store.ts: Trái tim điều phối nghiệp vụ & bộ đệm RAM     │
│  • 6 Services chuyên biệt : auth, googleAuth, hubSync, ai, alert, scheduler│
│  • server/adapters/gbpAdapter.ts : RealGbpAdapter gọi Google API chính thức│
└──────────────┬──────────────────────────────────┬──────────────────────────┘
               │                                  │
               ▼                                  ▼
┌──────────────────────────────┐   ┌─────────────────────────────────────────┐
│ POSTGRESQL 16 (Docker :5433) │   │ HAI ĐẦU API BÊN NGOÀI (ĐỘC LẬP NHAU)    │
│ • Database: a25_reviews      │   │ 1. Google Business Profile API (OAuth2) │
│ • 17 bảng chuẩn BA           │   │    accounts.list / locations.list       │
│ • Secret mã hóa AES-256-GCM  │   │    listReviews / batchGetReviews        │
│ • Trigger khóa audit_logs    │   │ 2. A25 Hotel Hub API (Bearer + HMAC)    │
└──────────────────────────────┘   │    GET /api/branches & POST <Ingest>    │
                                   └─────────────────────────────────────────┘
```

### Triết lý thiết kế cốt lõi (bám sát tài liệu BA)
1. **Không phải web CSKH song song**: CSKH vẫn thao tác trên `https://hub.a25hotels.vn`. Công cụ này chỉ làm nhiệm vụ kỹ thuật: *kết nối Google → kiểm tra/chống trùng/kiểm soát chính sách → đẩy sang A25 Hub → đối soát/log/cảnh báo*.
2. **Sạch 100% không có dữ liệu Mock trong code chạy thật**: Không có `MockGbpAdapter`, không có dữ liệu mẫu 67 khách sạn hay đánh giá giả. Khi khởi tạo trên DB trống, chỉ sinh duy nhất 3 tài khoản quản trị PCNTT.
3. **Mặc định an toàn tuyệt đối (Safe-by-Default Policy Gate)**: Toàn bộ cờ lưu dài hạn, lưu Raw JSON, lịch sử sửa đổi, AI phân tích và thống kê lịch sử F06 đều **TẮT (`false`)** cho tới khi có văn bản xác nhận của Google.

---

## 2. Bản đồ cấu trúc mã nguồn (Đọc xong biết ngay mỗi file làm gì)

### 2.1. Thư mục Backend (`prototype/server/` — 13 file)

| File | Vai trò & Trách nhiệm chính |
|---|---|
| `server/index.ts` | Điểm khởi chạy Express (`createApp()`). Khai báo toàn bộ route `/api/*`, middleware xác thực Bearer Token, kiểm tra quyền 3 vai trò (`hasAnyRole`), khởi động Cron Scheduler và kết nối DB. |
| `server/types.ts` | "Xương sống" kiểu dữ liệu TypeScript cho toàn hệ thống (dùng chung cho cả Backend và Frontend): `Hotel`, `GoogleConnection`, `GoogleLocation`, `Review`, `RawReviewPayload`, `GooglePolicyConfig`, `SchedulerConfig`, `HubDeliveryLog`, `LocationMetricSnapshot`, `OperationalAlert`, `AuditLog`... |
| `server/services/store.ts` | **Trung tâm điều phối (`PrototypeStore`)**: giữ trạng thái các thực thể trên RAM, thực thi logic nghiệp vụ (mapping chi nhánh, kéo `listReviews` & `batchGetReviews`, chống trùng, áp Policy Gate, chạy TTL Purge, chạy F06, CSV Import/Export, PA3, xử lý Pub/Sub, xóa/đọc lại từ SQL). |
| `server/db/postgresRepository.ts` | Lớp giao tiếp PostgreSQL (`pg.Pool`): tự khởi tạo **17 bảng + trigger `trg_audit_logs_immutable`** (`SCHEMA_SQL`), tải toàn bộ dữ liệu vào `store` (`loadIntoStore`), đồng bộ giao dịch (`syncFromStore` theo hàng đợi chống đụng độ), xóa giao dịch (`deleteHotelById`, `deleteAllHotels`, `purgeExpiredData`) và **mã hóa/giải mã AES-256-GCM** (`encryptJsonSecret` / `decryptJsonSecret`). |
| `server/adapters/gbpAdapter.ts` | **`RealGbpAdapter`**: gọi trực tiếp 4 endpoint chính thức của Google Business Profile API bằng OAuth 2.0 Access Token theo từng `connectionId`. Bắt chuẩn lỗi HTTP `401`/`403`/`429` thành `GbpApiError`. |
| `server/services/googleAuthService.ts` | **Quản lý OAuth 2.0 đa tài khoản**: lưu 1 cặp `clientId`/`clientSecret` dùng chung của A25, nhưng giữ Map `tokensByConnId` chứa `refreshToken` + `accessToken` riêng cho **N tài khoản Gmail** khác nhau. Tự sinh CSRF `state`, đổi `code` lấy token, và tự động gọi `oauth2.googleapis.com/token` làm mới Access Token trước khi hết hạn 60 giây. |
| `server/services/hubSyncService.ts` | **Giao tiếp 2 chiều A25 Hub**: (1) `fetchBranchesFromHub` kéo `GET /api/branches` kèm Bearer Token & tự bóc mảng JSON nhiều tầng; (2) `pushReviews` đóng gói **Contract `1.2-a25hub-connector`**, ký chữ ký `HMAC-SHA256(secret, timestamp + "." + body)`, phân tích kết quả đối soát (`acceptedCount`, `failedReviewIds`); (3) `retryDelivery` gửi lại đúng bản ghi lỗi tối đa 5 lần. |
| `server/services/schedulerService.ts` | **Lập lịch tự động (Cron)**: dùng `setInterval` (có `.unref()` để không treo process khi tắt/test), mỗi chu kỳ chạy tuần tự 4 bước: *kéo chi nhánh Hub (tùy chọn) → kéo review Google (`batchGetReviews` 50 KS/lô) → đẩy sang Hub (tùy chọn) → chạy dọn dẹp TTL tự động*. |
| `server/services/aiService.ts` | Bộ phân tích cảm xúc/12 chủ đề/mức độ ưu tiên & tóm tắt tiếng Việt, tích hợp **Guardrail cấm quy kết lỗi cá nhân nhân viên**. **Chỉ được gọi khi `policy.allowAiProcessing === true`**. |
| `server/services/alertService.ts` | **Cảnh báo vận hành chủ động**: ghi nhận lỗi OAuth (`401/403`), Quota `0 QPM` (`429`), Sync lỗi, Hub lỗi vào `operational_alerts` và bắn Webhook JSON ra ngoài (Slack/Telegram/Teams) kèm chữ ký `HMAC-SHA256`. |
| `server/services/authService.ts` | Xác thực người dùng nội bộ: băm mật khẩu bằng **`crypto.scryptSync` + salt ngẫu nhiên 16 byte** (so sánh bằng `timingSafeEqual` chống timing attack), cấp phiên **Bearer Token ký `HMAC-SHA256`** có hạn 24 giờ và danh sách thu hồi (`revokedTokens`) khi đăng xuất. |
| `server/middleware/rbac.ts` | Kiểm tra phân quyền 3 vai trò (`SYSTEM_ADMIN`, `CONNECTOR_OPERATOR`, `AUDITOR_VIEWER`) và tự ghi `audit_logs` khi có truy cập trái phép (`403`). |
| `server/data/seed.ts` | Chỉ chứa đúng **3 tài khoản khởi tạo PCNTT** khi DB lần đầu trống hoàn toàn. Không có bất kỳ dữ liệu mock nào khác. |

### 2.2. Thư mục Frontend (`prototype/src/` — 11 file)

| File | Vai trò & Trách nhiệm chính |
|---|---|
| `src/api.ts` | Hàm `apiFetch()` tự động gắn `Authorization: Bearer <token>`, tự đăng xuất + bật Toast vàng khi gặp `401`, và `downloadAuthenticatedCsv()` tải file CSV có xác thực. |
| `src/components/ToastContainer.tsx` | Hệ thống thông báo nổi toàn cục (`notify.success / error / warning / info`) — hoạt động theo mô hình pub/sub nhẹ không cần Redux. |
| `src/App.tsx` | Khung ứng dụng chính: kiểm tra phiên `/api/auth/me`, bắt kết quả redirect sau khi đăng nhập Google OAuth (`?googleConnected=...`), render Sidebar 5 mục & modal Đổi mật khẩu. |
| `src/pages/LoginPage.tsx` | Màn hình đăng nhập (email/mật khẩu). |
| `src/pages/OverviewPage.tsx` | **Màn hình 1**: Hướng dẫn 3 bước cho người mới, banner Cảnh báo lỗi cần xử lý, thẻ tổng quan. Chỉ `SYSTEM_ADMIN` mới thấy thẻ PostgreSQL/Policy Gate/Cron kỹ thuật. |
| `src/pages/GoogleConnectionsPage.tsx` | **Màn hình 2**: Quản lý đa tài khoản Gmail Google Business Profile (kết nối thêm, quét địa điểm, thu hồi). Khung cài đặt Client ID/Secret chỉ hiện với `SYSTEM_ADMIN`. |
| `src/pages/BranchesMappingPage.tsx` | **Màn hình 3**: Bảng chi nhánh & mapping 3 khóa, kéo từ A25 Hub (có ô dán Token trực tiếp hoặc dán JSON), xuất/nhập CSV, kiểm tra quyền/Quota, lấy đánh giá 1 KS hoặc hàng loạt, xóa chi nhánh / đọc lại từ SQL (chỉ Admin). |
| `src/pages/PolicyAndHubPage.tsx` | **Màn hình 4**: Với người thường chỉ hiện 3 nút gọn + bảng lịch sử gửi Hub & Retry. Với `SYSTEM_ADMIN` hiện đầy đủ Policy Gate, cấu hình Hub, F06 Metrics, Alerting Webhook, Pub/Sub và mẫu JSON Contract. |
| `src/pages/OpsLogsUsersPage.tsx` | **Màn hình 5**: 4 tab con — Hẹn giờ chạy tự động, Lịch sử Sync (+ Raw JSON chỉ Admin thấy), Nhật ký thao tác bất biến, và Quản lý 3 vai trò tài khoản (chỉ Admin). |

### 2.3. Bộ kiểm thử tự động (`prototype/tests/qa.test.ts`)
- Luôn khởi tạo `new PrototypeStore(testAdapter, undefined, { databaseUrl: null })` → **cô lập 100% trên RAM**, tuyệt đối **không chạm vào PostgreSQL thật (`a25_reviews`)**.
- Chứa sẵn 12 kịch bản kiểm thử toàn diện (`npm run test:qa`) dùng `TestFakeGbpAdapter` nội bộ trong file test và 1 mock HTTP server giả lập A25 Hub + Alert Webhook.

---

## 3. Giải phẫu 7 cơ chế lõi bên trong hệ thống

### Cơ chế 1: Luồng xác thực & phân quyền 3 lớp (Auth & RBAC)
1. Khi user đăng nhập `POST /api/auth/login`, `AuthService` xác minh mật khẩu bằng `scryptSync` so với chuỗi `salt:hash` lưu trong cột `users.password_hash`.
2. Nếu đúng, server tạo token dạng `<base64url(payload)>.<hmac_sha256_signature>` (hết hạn sau 24h) ký bằng `AUTH_SECRET`.
3. Mọi request tới `/api/*` (trừ `/auth/login`, `/auth/demo-accounts`, `/health`, `/google-oauth/callback`, `/google-pubsub/webhook`) đều đi qua middleware kiểm tra token + kiểm tra `revokedTokens` + kiểm tra `user.isActive === true`.
4. Tiếp theo, từng route kiểm tra vai trò bằng `hasAnyRole(req.currentUser, [...])`:
   - `SYSTEM_ADMIN`: toàn quyền (Policy Gate, Google Cloud OAuth config, Alert/PubSub config, Xóa chi nhánh, Đọc lại từ SQL, Quản lý user).
   - `CONNECTOR_OPERATOR`: vận hành hằng ngày (kéo chi nhánh Hub, đồng bộ đánh giá Google, đẩy Hub, Retry, xác nhận Alert, đổi lịch Cron, xuất/nhập CSV).
   - `AUDITOR_VIEWER`: chỉ đọc (`GET`) để kiểm tra đối chiếu; mọi thao tác ghi đều bị chặn `403`.
5. Song song ở Frontend, biến `isAdmin = userRoles.includes('SYSTEM_ADMIN')` **ẩn hoàn toàn** các khung kỹ thuật SQL/Policy/Token/Raw JSON khỏi giao diện của `OPERATOR` và `AUDITOR`.

---

### Cơ chế 2: Google Business Profile OAuth 2.0 Đa tài khoản (1 Project — N Gmail)
Đây là điểm quan trọng nhất theo BA Mục 3.1 & 3.2:
1. Chuỗi A25 chỉ cần **1 Google Cloud Project duy nhất** (`GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`), đã bật các API Business Profile và được Google duyệt **Basic API Access**.
2. Khi Admin bấm **Kết nối thêm tài khoản Google (OAuth 2.0)**:
   - Backend gọi `googleAuth.buildAuthorizeUrl(actorId, label)` → sinh mã `state` ngẫu nhiên 48 ký tự hex (hết hạn sau 15 phút để chống tấn công CSRF), trả URL Google với `scope=business.manage`, `access_type=offline`, `prompt=consent` (ép Google luôn cấp `refresh_token`).
   - Sau khi chủ tài khoản Gmail bấm **Cho phép**, Google chuyển hướng về `GET /api/google-oauth/callback?code=...&state=...`.
   - Backend xác minh `state`, đổi `code` lấy `access_token` + `refresh_token`, gọi `userinfo` lấy email Gmail, lưu vào `tokensByConnId.set(connId, ...)` và gọi `store.upsertGoogleConnection(...)`.
   - Toàn bộ bảng `tokensByConnId` được mã hóa **AES-256-GCM** rồi lưu vào 1 dòng `app_settings` (`key = 'google_oauth_config'`).
3. **Cách gọi API đúng tài khoản cho từng khách sạn**:
   - Mỗi dòng trong bảng `google_locations` mang khóa ngoại `google_connection_id` (trỏ tới đúng Gmail quản lý cơ sở đó).
   - Khi đồng bộ, `RealGbpAdapter` gọi callback `getValidAccessToken(connectionId)`: nếu `access_token` còn hạn > 60 giây thì dùng ngay; nếu sắp hết hạn thì tự dùng `refresh_token` của đúng `connectionId` đó xin `access_token` mới!
   - Nếu Admin bấm **Thu hồi** 1 tài khoản Gmail, hệ thống chỉ xóa `connectionId` đó khỏi `tokensByConnId` — các tài khoản Gmail khác vẫn chạy bình thường.

---

### Cơ chế 3: Thu thập đánh giá (`listReviews` & `batchGetReviews`), Chống trùng & Phát hiện sửa đổi
1. **Gom lô thông minh `batchGetReviews` (BA Mục 6.1 [2])**:
   - Google giới hạn `batchGetReviews` tối đa **50 địa điểm / 1 request** và phải nằm trong **cùng 1 Google Account**.
   - Trong `store.syncBatchReviews()`:
     - Bước 1: Gom tất cả `google_locations` đang hoạt động theo nhóm `(googleConnectionId :: googleAccountId)`.
     - Bước 2: Trong từng nhóm, cắt mảng theo từng lát **50 địa điểm (`i += 50`)**. Ví dụ 67 cơ sở (45 Bắc + 22 Nam) chỉ tốn đúng **2 request API** thay vì 67 request!
     - Bước 3: Mỗi lời gọi đi qua `callWithBackoff()` — nếu gặp `429` hoặc `5xx`, tự động ngủ theo cấp số nhân (`exponential backoff + jitter`) rồi thử lại.
2. **Phân trang đầy đủ (`nextPageToken`)**:
   - Cả `listReviews` và `batchGetReviews` đều chạy vòng lặp `do { ... } while (pageToken)` cho tới khi hết trang (hoặc dừng sớm khi chạy đồng bộ tăng dần `incremental` gặp `updateTime < lastSyncWatermark`).
3. **Chống trùng tuyệt đối & Phát hiện khách sửa đánh giá**:
   - Khóa chống trùng ở cả RAM lẫn PostgreSQL là cặp **`(google_location_id, google_review_id)`** (`UNIQUE` constraint).
   - Hệ thống tính **`contentHash = SHA-256(starRating | rawComment | googleReplyComment)`**.
   - Nếu `reviewId` đã tồn tại và `googleUpdateTime` hoặc `contentHash` thay đổi:
     - Đánh dấu `googleReviewState = 'EDITED_BY_CUSTOMER'`.
     - Nếu `policy.allowRevisionHistory === true` → lưu bản cũ vào `review_revision_history` trước khi cập nhật bản mới (nếu `false` thì ghi đè bản mới, không lưu lịch sử).

---

### Cơ chế 4: Cổng Chính sách Google (Policy Gate), Lưu trữ 2 tầng & Tự động xóa TTL
Mọi hành vi nhạy cảm với điều khoản Google đều bị chặn ngay tại tầng xử lý `store.ts`:

| Cờ Policy (Mặc định `false`) | Khi `false` (Mặc định an toàn) | Khi `true` (Sau khi Google duyệt bằng văn bản) |
|---|---|---|
| `allowLongTermStorage` | Mọi review & raw payload tự gắn hạn `expiresAt = now + retentionDays` (1–30 ngày). Bắt buộc nhập `googleWrittenApprovalRef` mới cho bật `true` (nếu thiếu trả lỗi `400`). | `expiresAt = null` (lưu dài hạn, không bị TTL Purge xóa). |
| `allowRawPayloadStorage` | Bỏ qua hoàn toàn việc ghi bảng tầng 1 `raw_review_payloads` và không gửi `rawPayloads` sang Hub. | Ghi nguyên văn JSON response của Google theo từng trang vào `raw_review_payloads`. |
| `allowRevisionHistory` | Không ghi `review_revision_history` khi khách sửa đánh giá. | Lưu đầy đủ lịch sử sao/bình luận cũ mỗi khi khách chỉnh sửa. |
| `allowAiProcessing` | Không gọi `analyzeReviewWithAi()`, không ghi `review_analysis`/`review_topics`, không đính kèm `aiMetadata` khi đẩy sang Hub. | Chạy AI phân tích lưu tách bảng riêng, không ghi đè nội dung gốc. |
| `allowHistoricalMetrics` | Không ghi `location_metrics_snapshots`; gọi `GET /api/metrics/summary` trả **`HTTP 403`**. | Ghi snapshot chỉ số theo ngày (múi giờ `Asia/Ho_Chi_Minh`) và mở API thống kê lập trình F06. |

- **Cơ chế TTL Auto-Purge (`runRetentionPurge`)**: Khi chạy định kỳ theo Cron (hoặc bấm tay), xóa nguyên tử trong 1 transaction PostgreSQL tất cả dòng `raw_review_payloads` có `expires_at <= NOW()` và `reviews` có `google_cache_expires_at <= NOW()` (cascade xóa luôn `review_analysis`, `review_topics`, `review_revision_history` đi kèm).

---

### Cơ chế 5: Đồng bộ 2 chiều A25 Hub, Chữ ký chống giả mạo & Đối soát Retry
1. **Chiều kéo chi nhánh (`GET /api/branches`)**:
   - `hubSyncService.fetchBranchesFromHub()` tự động gỡ bỏ chữ `Bearer ` nếu người dùng dán thừa, gọi `GET` với `Authorization: Bearer <token>`, tự tìm mảng JSON kể cả khi bọc lồng 2 cấp (`data.items`, `data.branches`, `data.rows`, `result`...).
   - `store.syncBranchesFromHubList()` lọc bỏ các mã rác (`OTHER`, `KHAC`, `ha noi 01`), đối chiếu theo `hubHotelId` / `hotelCode` / tên chuẩn hóa không dấu để **upsert không trùng** và **không tự sinh `google_location` giả**.
2. **Chiều đẩy đánh giá (`POST <Hub Webhook URL>`)**:
   - Đóng gói JSON theo Contract `1.2-a25hub-connector` (kèm `deliveryId` làm khóa idempotency và `policySnapshot`).
   - Ký chữ ký chống giả mạo và chống phát lại (replay attack):
     ```
     X-A25-Timestamp: <unix_seconds>
     X-A25-Signature: sha256=HMAC_SHA256(secretToken, "<timestamp>.<rawBody>")
     ```
   - Khi Hub trả phản hồi JSON (`{ acceptedCount, failedReviewIds }`):
     - Nếu `failedReviewIds.length > 0` hoặc `acceptedCount < sentCount` → ghi trạng thái **`PARTIAL`** vào `hub_delivery_logs` + tự phát **Cảnh báo vận hành**.
     - Nếu HTTP 4xx/5xx hoặc mất mạng → ghi **`FAILED`** + lưu payload vào `pendingRetryPayloads` + phát Cảnh báo.
   - Khi bấm **Thử lại (`POST /api/hub/deliveries/:id/retry`)**: giữ nguyên `deliveryId`, chỉ đóng gói lại các bản ghi lỗi (nếu có `failedReviewIds`), tăng `retryCount` (giới hạn tối đa **5 lần**) để không bao giờ gây vòng lặp vô hạn hay trùng bản ghi.

---

### Cơ chế 6: Cách hoạt động của RAM Cache ↔ PostgreSQL (Rất quan trọng khi sửa DB bằng DBeaver!)
Để hệ thống phản hồi cực nhanh (<10ms) nhưng vẫn bền vững trên PostgreSQL 16, `PrototypeStore` + `PostgresRepository` vận hành theo mô hình **Write-Behind Serialized Sync**:

1. **Lúc khởi động server (`createApp`)**:
   - Chạy `SCHEMA_SQL` (`CREATE TABLE IF NOT EXISTS` + `ALTER TABLE` nâng cấp cột + trigger bất biến `trg_audit_logs_immutable`).
   - Gọi `loadIntoStore(store)`: nếu bảng `users` có > 0 dòng thì tải toàn bộ 17 bảng từ PostgreSQL lên RAM (`store.*`). Nếu `users = 0` (DB trắng tinh lần đầu deploy) mới seed 3 user PCNTT.
2. **Lúc ghi dữ liệu bình thường**:
   - Mọi thao tác trên web cập nhật RAM trước, rồi gọi `store.persistChanges()` → `pgRepo.scheduleSync(store)`.
   - `scheduleSync` dùng cơ chế hàng đợi đơn (`syncRunning` + `syncQueued`): đảm bảo **không bao giờ có 2 transaction ghi chồng lên nhau**, mỗi lượt ghi bọc trong `BEGIN ... COMMIT` (có `ROLLBACK` nếu lỗi).
3. **Lúc xóa chi nhánh / đọc lại từ SQL (đã thiết kế đặc biệt để tránh RAM ghi đè DB)**:
   - Xóa từ Web (`DELETE /api/hotels/:id` hoặc `DELETE /api/hotels`) sẽ chờ hàng đợi cũ xong (`flushDatabase()`), xóa trên RAM **và chạy lệnh `DELETE` trực tiếp trong PostgreSQL** trong cùng 1 transaction.
   - Nếu bạn xóa/sửa trực tiếp trong **DBeaver** khi Backend đang chạy: nhớ bấm **Commit** trong DBeaver rồi bấm nút **`Đọc lại từ SQL`** (`POST /api/system/reload-from-db`) trên Màn hình 3 — lệnh này gọi thẳng `loadIntoStore(store)` **không flush RAM**, kéo sạch trạng thái mới nhất từ PostgreSQL lên Web!

---

### Cơ chế 7: Bảo mật mật mã & Audit Log bất biến
1. **Mã hóa bí mật tại nghỉ (Encryption at Rest)**:
   - Toàn bộ thông tin nhạy cảm (`google_oauth_config`, `a25_hub_config`, `alert_config`, `pubsub_config`) trước khi ghi vào cột `app_settings.encrypted_value` đều được mã hóa bằng **AES-256-GCM** (`scryptSync(DB_ENCRYPTION_KEY)` làm khóa 32-byte + IV ngẫu nhiên 12-byte + AuthTag 16-byte kiểm tra toàn vẹn).
   - Nếu ai đó đọc trực tiếp bảng `app_settings` trong DBeaver cũng chỉ thấy chuỗi mã hóa base64, không đọc được Refresh Token hay Hub Token.
2. **Audit Log bất biến ở tầng Database**:
   - PostgreSQL gắn trigger `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE ON audit_logs`) ném ngoại lệ ngay lập tức nếu bất kỳ ai (kể cả SQL tay) cố tình sửa hoặc xóa nhật ký.
   - Code tuân thủ tuyệt đối nguyên tắc: **không ghi nội dung đánh giá khách hàng, không ghi mật khẩu, không ghi token vào `audit_logs`**.

---

## 4. Cẩm nang tra nhanh cho người phát triển ("Muốn sửa cái gì thì mở file nào?")

| Bạn muốn thay đổi / kiểm tra điều gì? | Mở đúng file này |
|---|---|
| Thêm/sửa một API endpoint mới hoặc đổi quyền RBAC | `prototype/server/index.ts` & `prototype/server/middleware/rbac.ts` |
| Sửa cách gọi Google Business Profile API (URL, `readMask`, `pageSize`) | `prototype/server/adapters/gbpAdapter.ts` |
| Sửa luồng OAuth 2.0, scope hoặc thời gian làm mới Access Token | `prototype/server/services/googleAuthService.ts` |
| Sửa cấu trúc JSON gửi sang A25 Hub hoặc cách đọc JSON từ `/api/branches` | `prototype/server/services/hubSyncService.ts` |
| Sửa quy tắc Policy Gate, TTL Purge, chống trùng, CSV, F06 hoặc Pub/Sub | `prototype/server/services/store.ts` |
| Thêm bảng/cột mới trong PostgreSQL hoặc chỉnh câu SQL lưu/tải | `prototype/server/db/postgresRepository.ts` |
| Sửa chu kỳ chạy ngầm định kỳ (Cron) | `prototype/server/services/schedulerService.ts` |
| Sửa luật AI phân loại chủ đề/cảm xúc hoặc từ khóa khủng hoảng | `prototype/server/services/aiService.ts` |
| Sửa định dạng bản tin bắn Webhook cảnh báo (Slack/Telegram/Teams) | `prototype/server/services/alertService.ts` |
| Sửa giao diện 1 trong 5 màn hình hoặc nút bấm/thông báo Toast | `prototype/src/pages/*.tsx` & `prototype/src/components/ToastContainer.tsx` |
| Thêm kịch bản test tự động trước khi deploy | `prototype/tests/qa.test.ts` (chạy `npm run test:qa`) |

---

## 5. Checklist kỹ thuật trước khi Deploy lên máy chủ sản xuất (Production)

1. **Biến môi trường (`.env.local` trên server thật)**:
   - Sinh mới ngẫu nhiên `DB_ENCRYPTION_KEY` (≥ 32 ký tự) và `AUTH_SECRET` (≥ 32 ký tự) — **không dùng chuỗi mặc định** và sao lưu an toàn `DB_ENCRYPTION_KEY` (nếu mất khóa này sẽ không giải mã được token trong `app_settings`).
   - Đổi mật khẩu user PostgreSQL mạnh hơn `a25_dev_password` và giới hạn cổng PostgreSQL chỉ nghe `127.0.0.1` / mạng nội bộ.
2. **Build sản xuất**:
   - Chạy `npm run build` để biên dịch Frontend ra thư mục tĩnh `prototype/dist/` và kiểm tra `tsc --noEmit` (0 lỗi).
   - Chạy `npm run test:qa` đảm bảo **12/12 PASS**.
3. **Vận hành Production**:
   - Chạy bằng Reverse Proxy (Nginx / Caddy) bật **HTTPS** cho cả giao diện và API (`https://gbp-connector.a25hotels.vn`).
   - Dùng `PM2` hoặc `systemd` / Docker container quản lý tiến trình Node.js để tự khởi động lại nếu server reboot.
   - Bật sao lưu định kỳ (`pg_dump`) database `a25_reviews` theo chính sách lưu trữ của A25.
