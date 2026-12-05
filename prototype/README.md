# A25 Google Business Profile Connector & PCNTT Admin Console (Giai đoạn 1)

Dịch vụ trung gian kỹ thuật tích hợp hai đầu API do **Phòng Công nghệ Thông tin (PCNTT)** vận hành, bám sát 100% tài liệu BA (`Bao_cao_phuong_an_Google_Maps_A25_Hub_PCNTT_tich_hop_hai_dau_API.docx`):

```
Google Business Profile API (OAuth 2.0 đa tài khoản)
        │  accounts.list / locations.list / listReviews / batchGetReviews (50 KS/lô)
        ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  A25 GBP Connector (Node.js/TypeScript + PostgreSQL 16 — 17 bảng chuẩn) │
│  • Cổng Chính sách Google (Policy Gate — mặc định TẮT lưu dài hạn/AI)   │
│  • Lưu trữ 2 tầng: raw_review_payloads (tầng 1) + reviews (tầng 2)      │
│  • Snapshot chỉ số F06 + Cảnh báo Webhook + Google Cloud Pub/Sub        │
│  • Tự động dọn dữ liệu hết hạn TTL (max 30 ngày) + Cron Scheduler       │
│  • Nhật ký kỹ thuật audit_logs bất biến (trigger PostgreSQL)            │
└─────────────────────────────────────────────────────────────────────────┘
        │  REST API độc lập (Bearer Token / API Key + HMAC-SHA256)
        ▼
A25 Hotel Hub (https://hub.a25hotels.vn / https://api-hub.a25hotels.vn)
```

## Phạm vi chuẩn Giai đoạn 1
- **Chỉ dùng Google Business Profile API + OAuth 2.0** (1 Google Cloud Project chung của A25 hỗ trợ kết nối **nhiều tài khoản Google đồng thời** cho 67+ cơ sở). Không dùng Google Places API (API key), không dùng Outscraper, không scraping.
- **Không xây web vận hành CSKH song song** — toàn bộ nghiệp vụ xem/trả lời đánh giá, phiếu xử lý CSKH, KPI/Heatmap nằm tập trung trên **A25 Hotel Hub**.
- **Không tự động đăng phản hồi lên Google (`updateReply`)** trong Giai đoạn 1.
- **3 vai trò kỹ thuật PCNTT**: `SYSTEM_ADMIN`, `CONNECTOR_OPERATOR`, `AUDITOR_VIEWER`.
- **5 màn hình quản trị PCNTT**:
  1. Tổng quan & Giám sát (PostgreSQL 15 bảng, Policy Gate, thao tác nhanh)
  2. Google OAuth 2.0 (Đa tài khoản + quét địa điểm + thu hồi độc lập)
  3. Chi nhánh & Bảng Mapping 3 khóa (`Mã A25 ↔ Google Account/Location ID ↔ Hub Branch ID` + tọa độ `latitude`/`longitude` + `batchGetReviews`)
  4. Cổng Chính sách Google (Policy Gate + TTL Purge) & Tích hợp A25 Hub (Đối soát `hub_delivery_logs` + Retry tối đa 5 lần + JSON Contract `1.2-a25hub-connector`)
  5. Lịch Cron Scheduler, Nhật ký `sync_jobs` / `raw_review_payloads`, Audit Log bất biến & Tài khoản PCNTT

## Chạy cục bộ với PostgreSQL (Docker)

```bash
# 1. Khởi động PostgreSQL 16 trên localhost:5433
docker compose up -d

# 2. Cài đặt phụ thuộc & cấu hình .env.local (xem .env.example)
npm install

# 3. Chạy Backend (4000) + Frontend (5173)
npm run dev

# 4. Kiểm tra build & chạy QA Test Suite (cô lập không chạm DB thật)
npm run build
npm run test:qa
```

### Tài khoản PCNTT khởi tạo (mật khẩu mặc định `A25@123456`)
- `admin.it@a25hotels.vn` — Quản trị hệ thống (`SYSTEM_ADMIN`)
- `operator.pcntt@a25hotels.vn` — Vận hành Connector (`CONNECTOR_OPERATOR`)
- `auditor.a25@a25hotels.vn` — Kiểm toán / Chỉ xem (`AUDITOR_VIEWER`)
