# TÀI LIỆU KỸ THUẬT TÍCH HỢP HAI ĐẦU API: GOOGLE BUSINESS PROFILE ↔ A25 HOTEL HUB (V1.2)

- **Đơn vị thực hiện**: Phòng Công nghệ Thông tin (PCNTT) – Chuỗi Khách sạn A25
- **Căn cứ nghiệp vụ**: `Bao_cao_phuong_an_Google_Maps_A25_Hub_PCNTT_tich_hop_hai_dau_API.docx` (Mục 1–14 & Phụ lục 1–4)
- **Phạm vi Giai đoạn 1**: Dịch vụ trung gian kỹ thuật (`A25 GBP Connector`) kết nối **Google Business Profile API (OAuth 2.0 đa tài khoản)** với **A25 Hotel Hub (`hub.a25hotels.vn` / `api-hub.a25hotels.vn`)**. Không xây dựng website CSKH song song; không dùng Places API key / Outscraper / scraping; không tự động đăng phản hồi (`updateReply`).

---

## 1. Kiến trúc tổng thể & 17 bảng PostgreSQL chuẩn BA

```
Google Business Profile API (OAuth 2.0 đa tài khoản, scope: business.manage)
   ├─ accounts.list / locations.list (vai trò PRIMARY_OWNER / OWNER / MANAGER)
   ├─ accounts.locations.reviews.list (phân trang tối đa 50/trang)
   ├─ batchGetReviews (gom lô tối đa 50 địa điểm / request theo từng tài khoản)
   └─ Google Cloud Pub/Sub Webhook (POST /api/google-pubsub/webhook — nâng cao real-time)
            │
            ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  A25 GBP Connector (Node.js/TypeScript + PostgreSQL 16 — 17 bảng chuẩn)    │
│  • Policy Gate mặc định TẮT lưu dài hạn / Raw JSON / AI / Lịch sử / F06   │
│  • Lưu trữ 2 tầng: raw_review_payloads (tầng 1) + reviews (tầng 2)         │
│  • Chống trùng tuyệt đối: UNIQUE(google_location_id, google_review_id)     │
│  • Tự động xóa dữ liệu hết hạn TTL (1–30 ngày) & Cron Scheduler            │
│  • Snapshot chỉ số theo kỳ (location_metrics_snapshots) + Thống kê F06     │
│  • Cảnh báo vận hành chủ động (operational_alerts + Webhook HMAC-SHA256)   │
│  • Audit Log bất biến (audit_logs — trigger cấm UPDATE/DELETE, sạch token) │
└────────────────────────────────────────────────────────────────────────────┘
            │  REST API độc lập (Bearer Token / API Key Header + HMAC-SHA256)
            ▼
A25 Hotel Hub (https://api-hub.a25hotels.vn)
   ├─ Chiều kéo danh mục chi nhánh: GET /api/branches (khớp mã A25, Hub ID, lat/lng)
   ├─ Chiều đẩy đánh giá (PA1/PA2): POST <Hub Ingest Endpoint> (Contract 1.2)
   └─ Dự phòng chuyển tiếp (PA3): GET /api/hub/export-pa3-csv (UTF-8 BOM CSV)
```

### Danh sách 17 bảng PostgreSQL (`a25_reviews`)
1. `users` — Tài khoản vận hành PCNTT (3 vai trò: `SYSTEM_ADMIN`, `CONNECTOR_OPERATOR`, `AUDITOR_VIEWER`)
2. `user_roles` — Phân quyền RBAC kỹ thuật
3. `hotels` — Danh mục chi nhánh A25 (`hotel_code`, `hub_hotel_id`, `latitude`, `longitude`, `region`)
4. `google_connections` — Đa tài khoản Google Business Profile OAuth 2.0 (1 Google Cloud Project chung)
5. `google_locations` — Ánh xạ 3 khóa (`hotel_id ↔ google_connection_id ↔ google_account_id/location_id`, `google_account_role`)
6. `topic_catalog` — Danh mục 12 chủ đề chuẩn hóa
7. `sync_jobs` — Nhật ký lượt đồng bộ (`LIST_REVIEWS` / `BATCH_GET_REVIEWS`, `MANUAL` / `SCHEDULED` / `PUBSUB`)
8. `raw_review_payloads` — **Tầng 1**: Nguyên văn JSON Google trả về (chỉ ghi khi `allowRawPayloadStorage = true`)
9. `reviews` — **Tầng 2**: Đánh giá chuẩn hóa (`UNIQUE(google_location_id, google_review_id)`, `google_cache_expires_at` TTL)
10. `review_revision_history` — Lịch sử khách chỉnh sửa sao/nội dung (chỉ ghi khi `allowRevisionHistory = true`)
11. `review_analysis` — Kết quả AI tách biệt hoàn toàn với dữ liệu gốc (chỉ chạy khi `allowAiProcessing = true`)
12. `review_topics` — Gắn nhãn chủ đề từ AI (tách biệt với nhãn CSKH hiệu chỉnh trên Hub)
13. `hub_delivery_logs` — Đối soát Gửi / Hub nhận / Lỗi (`failed_review_ids`) + Retry có giới hạn (tối đa 5 lần)
14. `location_metrics_snapshots` — Snapshot chỉ số theo kỳ (chỉ ghi khi `allowHistoricalMetrics = true`)
15. `operational_alerts` — Cảnh báo lỗi OAuth / Quota `0 QPM` / Sync / Hub (có Webhook & trạng thái `OPEN`/`ACKNOWLEDGED`)
16. `audit_logs` — Nhật ký kỹ thuật bất biến (trigger `trg_audit_logs_immutable`, không chứa nội dung review/token)
17. `app_settings` — Cấu hình Policy Gate, Scheduler & Secret mã hóa AES-256-GCM (OAuth, Hub, Alert, Pub/Sub)

---

## 2. Hợp đồng API (JSON Contract `1.2-a25hub-connector`) gửi sang A25 Hub

### 2.1. Headers bảo mật bắt buộc
- `Content-Type: application/json`
- `Authorization: Bearer <HUB_API_TOKEN>` *(hoặc custom header `<apiKeyHeaderName>: <HUB_API_KEY>` theo tài liệu Hub)*
- `X-A25-Delivery-Id: <deliveryId>` *(dùng chống trùng lặp idempotency phía Hub)*
- `X-A25-Event: REVIEWS_BATCH_SYNC | HUB_CONNECTION_TEST`
- `X-A25-Timestamp: <unix_seconds>`
- `X-A25-Signature: sha256=<HMAC_SHA256(secretToken, "${timestamp}.${rawBody}")>`

### 2.2. Cấu trúc JSON Request Body
```json
{
  "schemaVersion": "1.2-a25hub-connector",
  "deliveryId": "dlv-abc12345",
  "eventType": "REVIEWS_BATCH_SYNC",
  "sourceSystem": "A25_GBP_CONNECTOR",
  "policySnapshot": {
    "allowRawPayloadStorage": false,
    "allowLongTermStorage": false,
    "retentionDays": 30,
    "allowAiProcessing": false,
    "googleWrittenApprovalRef": ""
  },
  "sentAt": "2026-12-04T08:00:00.000Z",
  "summary": {
    "hotelCount": 1,
    "reviewCount": 1,
    "rawPayloadCount": 0
  },
  "items": [
    {
      "externalReviewId": "loc-hn-29::google-review-unique-id-001",
      "googleLocationId": "loc-hn-29",
      "googleReviewId": "google-review-unique-id-001",
      "businessDate": "2026-12-04",
      "branchId": "385-HOANG-QUOC-VIET",
      "branchName": "385 Hoàng Quốc Việt",
      "hotelCode": "385-HOANG-QUOC-VIET",
      "region": "Hà Nội",
      "customerName": "Nguyễn Hoàng Nam",
      "roomNumber": "502",
      "channel": "Google Maps",
      "categories": [],
      "reviewType": "Phản ánh",
      "processingStatus": "Chờ xử lý",
      "responderName": null,
      "shortSummary": null,
      "fullContent": "Nội dung khách đánh giá...",
      "starRating": 1,
      "googleCreateTime": "2026-12-04T07:30:00.000Z",
      "googleUpdateTime": "2026-12-04T07:30:00.000Z",
      "googleReplyComment": null,
      "googleReplyUpdateTime": null,
      "googleMapsUrl": "https://www.google.com/maps/search/?api=1&query=..."
    }
  ],
  "hotels": [
    {
      "hotelCode": "385-HOANG-QUOC-VIET",
      "hubHotelId": "385-HOANG-QUOC-VIET",
      "googleLocationId": "loc-hn-29",
      "branchName": "385 Hoàng Quốc Việt",
      "hotelName": "A25 Hotel - 385 Hoàng Quốc Việt",
      "region": "Hà Nội",
      "latitude": 21.0468,
      "longitude": 105.7867
    }
  ]
}
```
> **Lưu ý Policy Gate**: `aiMetadata` chỉ được đính kèm khi `allowAiProcessing = true`; `rawPayloads` chỉ được đính kèm khi `allowRawPayloadStorage = true`.

### 2.3. Cấu trúc JSON Response phía A25 Hub cần trả về để đối soát
```json
{
  "acceptedCount": 10,
  "failedReviewIds": ["google-review-id-loi-01"],
  "message": "Đã tiếp nhận 10/11 bản ghi"
}
```
- Nếu `failedReviewIds` khác rỗng hoặc `acceptedCount < sentCount`, Connector tự động ghi trạng thái `PARTIAL` trong `hub_delivery_logs`, bắn **Cảnh báo vận hành**, và cho phép bấm **Thử lại (Retry)** chỉ gửi lại các bản ghi lỗi (tối đa 5 lần).

---

## 3. Cổng Chính sách Google & Bộ 7 câu hỏi gửi Google bằng văn bản (Phụ lục 3 BA)

Trước khi PCNTT bật bất kỳ cờ nào (`allowLongTermStorage`, `allowRawPayloadStorage`, `allowRevisionHistory`, `allowAiProcessing`, `allowHistoricalMetrics`), cần gửi biểu mẫu hỗ trợ chính thức từ trang *Google Business Profile APIs Policies* với sơ đồ luồng `Google API → A25 Connector → API Hub → Database Hub` và yêu cầu xác nhận bằng văn bản cho 7 câu hỏi:

1. **Chuyển JSON & ghi vào Database Hub**: A25 sở hữu Google Cloud Project, PCNTT xây connector gọi API bằng OAuth 2.0 rồi chuyển JSON qua API nội bộ vào database A25 Hotel Hub (do đối tác vận hành theo hợp đồng) có được phép không?
2. **Lưu nguyên payload JSON & dữ liệu chuẩn hóa lâu dài**: Có được lưu nguyên payload JSON, nội dung review, số sao, thời gian, tên người đánh giá, phản hồi doanh nghiệp lâu dài trong DB Hub không? Thời hạn, backup và yêu cầu xóa là gì?
3. **Xử lý AI & lưu kết quả suy diễn**: Có được dùng AI để phân loại cảm xúc, chủ đề, tóm tắt (không dùng huấn luyện mô hình) và lưu kết quả suy diễn lâu dài không? Quy định đối với nhà cung cấp AI bên thứ ba xử lý theo chỉ dẫn của A25?
4. **Thống kê & chỉ số lịch sử (F06)**: Các trường `averageRating`, `totalReviewCount`, số lượng/phân bố sao theo tháng/quý/năm có được lưu snapshot theo kỳ để lập báo cáo lịch sử không?
5. **Vai trò bên vận hành A25 Hub**: Đơn vị phát triển/vận hành A25 Hub theo hợp đồng có được xem là bên xử lý thay mặt A25 trong cùng mục đích nội bộ không? Có yêu cầu hợp đồng/kiểm toán bổ sung không?
6. **Trường hợp chỉ cho phép lưu tạm (tối đa 30 ngày)**: Phạm vi trường được lưu tạm, điều kiện không tổng hợp/thao tác, và quy định xóa tự động TTL áp dụng cụ thể như thế nào?
7. **Căn cứ điều khoản & hướng dẫn kiến trúc**: Đề nghị Google cung cấp căn cứ chính sách cụ thể để A25 chốt phạm vi triển khai đúng chuẩn ngay từ đầu.

> Khi có văn bản phản hồi từ Google, `SYSTEM_ADMIN` nhập mã công văn/case ID vào ô **`googleWrittenApprovalRef`** tại **Màn hình 4 (Policy Gate & A25 Hub)** để mở đúng phạm vi được Google xác nhận.
