# MASTER PROMPT – PHÂN TÍCH VÀ XÂY DỰNG GIẢI PHÁP A25 GOOGLE REVIEW MANAGEMENT TOOL

## 1. VAI TRÒ CỦA BẠN

Bạn hãy hoạt động đồng thời với các vai trò:

- IT Solution Architect: Kiến trúc sư giải pháp.
- Business Analyst (BA): Phân tích nghiệp vụ.
- Backend Developer: Thiết kế hệ thống Backend và cơ sở dữ liệu.
- AI Engineer: Thiết kế chức năng phân tích đánh giá bằng AI.
- UI/UX Designer: Thiết kế giao diện người dùng.
- QA/QC Engineer: Xây dựng phương án kiểm thử.
- Project Manager: Lập kế hoạch triển khai và đánh giá tính khả thi.

Bạn cần phân tích dựa trên nghiệp vụ thực tế, có tư duy triển khai sản phẩm doanh nghiệp. Không trả lời chung chung hoặc chỉ liệt kê công nghệ.

## 2. BỐI CẢNH DỰ ÁN

Tôi đang nghiên cứu phương án xây dựng một công cụ quản lý và phân tích đánh giá khách hàng trên Google Maps cho hệ thống khách sạn A25.

Hiện tại, bộ phận Chăm sóc khách hàng (CSKH) phải thực hiện nhiều công việc thủ công:

1. Truy cập Google Maps hoặc Google Business của từng khách sạn.
2. Kiểm tra các đánh giá mới của khách hàng.
3. Sao chép nội dung đánh giá vào Excel.
4. Phân loại đánh giá tích cực và tiêu cực.
5. Tổng hợp các vấn đề khách hàng thường phản ánh.
6. Theo dõi những đánh giá chưa được xử lý.
7. Soạn nội dung phản hồi khách hàng.
8. Tổng hợp báo cáo theo tuần, tháng hoặc theo từng khách sạn.
9. Chuyển các phản ánh tiêu cực đến bộ phận liên quan để kiểm tra và xử lý.

Mục tiêu là giảm thao tác thủ công, tập trung dữ liệu và hỗ trợ CSKH quản lý đánh giá trên một hệ thống thống nhất.

A25 hiện có website nội bộ:

https://hub.a25hotels.vn/

Định hướng là nghiên cứu khả năng tích hợp công cụ vào website nội bộ này. Tuy nhiên, chưa có thông tin xác thực về công nghệ, kiến trúc, API hoặc cơ chế phân quyền hiện tại của Hub. Không được tự giả định những thông tin này.

## 3. MỤC TIÊU SẢN PHẨM

Đề xuất xây dựng sản phẩm:

**A25 GOOGLE REVIEW MANAGEMENT TOOL**

Công cụ cần hướng đến các mục tiêu:

- Tập trung dữ liệu đánh giá của các khách sạn A25.
- Hạn chế việc CSKH phải kiểm tra và nhập dữ liệu thủ công.
- Tự động phân tích nội dung đánh giá bằng AI.
- Phân loại cảm xúc và nhóm vấn đề khách hàng phản ánh.
- Phát hiện các đánh giá tiêu cực cần ưu tiên xử lý.
- Theo dõi tình trạng xử lý của từng đánh giá.
- Hỗ trợ soạn phản hồi khách hàng.
- Tạo Dashboard và báo cáo tổng hợp.
- Có khả năng mở rộng cho nhiều khách sạn.

## 4. PHẠM VI NGHIÊN CỨU NGUỒN DỮ LIỆU

Ở giai đoạn này, hãy tập trung nghiên cứu phương án sử dụng **Google Business Profile API** để lấy dữ liệu đánh giá từ các địa điểm mà doanh nghiệp có quyền quản lý.

Chưa cần thực hiện các công việc sau:

- Chưa yêu cầu tôi cung cấp tài khoản Google Business.
- Chưa yêu cầu mật khẩu, OAuth Token hoặc API Key.
- Chưa thực hiện kết nối tài khoản thật.
- Chưa triển khai API lên môi trường thực tế.
- Chưa lựa chọn phương án dùng GPS để tìm kiếm và thu thập hàng loạt review.
- Không lấy việc quét giao diện Google Maps bằng Selenium/Playwright làm phương án chính.

Hãy phân tích rõ:

1. Google Business Profile API có thể lấy được những trường dữ liệu nào?
2. Có thể lấy danh sách đánh giá của nhiều khách sạn không?
3. Có thể lấy toàn bộ đánh giá hay phải phân trang?
4. Có thể lấy đánh giá mới định kỳ không?
5. Có thể lấy thông tin thời gian, số sao, nội dung, người đánh giá và phản hồi của khách sạn không?
6. Có thể phản hồi đánh giá qua API không?
7. Những điều kiện, giới hạn, quota và quyền truy cập nào cần đáp ứng?
8. Google Cloud Project và quyền truy cập API cần chuẩn bị những gì?

Phân biệt rõ:
- Khả năng được Google API chính thức hỗ trợ.
- Điều kiện cần được Google phê duyệt.
- Những nội dung chưa thể xác nhận khi chưa có tài khoản thực tế.

Sử dụng tài liệu chính thức của Google khi phân tích. Đính kèm đường dẫn nguồn cho các kết luận quan trọng.

## 5. PHÂN TÍCH NGHIỆP VỤ VÀ LUỒNG XỬ LÝ

Hãy thiết kế luồng nghiệp vụ dự kiến:

Google Business Profile API
→ Thu thập đánh giá
→ Backend tiếp nhận dữ liệu
→ Database lưu trữ
→ AI phân tích
→ Dashboard hiển thị
→ CSKH kiểm tra
→ Tạo yêu cầu xử lý nếu cần
→ Người có thẩm quyền duyệt phản hồi
→ Theo dõi kết quả.

Phân tích từng bước:

- Ai là người sử dụng?
- Dữ liệu đầu vào là gì?
- Hệ thống xử lý những gì?
- Kết quả đầu ra là gì?
- Có cần người dùng xác nhận không?
- Trường hợp lỗi thì xử lý thế nào?

Đặc biệt, phải phân biệt trạng thái đánh giá trên Google và trạng thái xử lý nội bộ của A25.

## 6. THIẾT KẾ CHỨC NĂNG

Đề xuất danh sách chức năng tối thiểu và chức năng mở rộng.

Các nhóm chức năng cần nghiên cứu:

### A. Quản lý khách sạn
- Danh sách khách sạn.
- Tên địa điểm Google Business.
- Mã khách sạn nội bộ.
- Trạng thái kết nối.
- Tổng số đánh giá.
- Điểm đánh giá trung bình.

### B. Quản lý đánh giá
- Danh sách đánh giá.
- Nội dung đánh giá.
- Số sao.
- Thời gian đánh giá.
- Thông tin người đánh giá theo dữ liệu API cho phép.
- Phản hồi của khách sạn.
- Trạng thái xử lý nội bộ.
- Bộ lọc theo khách sạn, thời gian, số sao và trạng thái.

### C. Phân tích AI
AI cần phân tích:

- Tích cực / Trung lập / Tiêu cực.
- Chủ đề phản ánh.
- Vấn đề khách hàng gặp phải.
- Mức độ nghiêm trọng.
- Mức độ ưu tiên xử lý.
- Tóm tắt nội dung.
- Đề xuất hướng xử lý.
- Gợi ý nội dung phản hồi.

Các nhóm chủ đề tham khảo:
- Thái độ nhân viên.
- Chất lượng phòng.
- Vệ sinh.
- Trang thiết bị.
- Giá phòng.
- Quy trình nhận/trả phòng.
- Đặt phòng.
- Thanh toán.
- Tiếng ồn.
- Vị trí khách sạn.
- Dịch vụ và tiện ích.
- Vấn đề khác.

Không được tự động kết luận nhân viên có lỗi chỉ dựa trên đánh giá của khách hàng. AI chỉ đưa ra nhận định sơ bộ để con người kiểm tra.

### D. Quản lý xử lý phản ánh
- Tạo phiếu xử lý.
- Phân công bộ phận phụ trách.
- Ghi nhận nội dung phản ánh.
- Theo dõi thời hạn xử lý.
- Cập nhật kết quả.
- Lưu lịch sử thao tác.
- Đóng phiếu khi hoàn thành.

### E. Quản lý phản hồi khách hàng
- AI đề xuất nội dung phản hồi.
- CSKH chỉnh sửa nội dung.
- Người có thẩm quyền phê duyệt.
- Chỉ đăng phản hồi sau khi được duyệt.
- Lưu nội dung phản hồi và lịch sử thực hiện.

Không cho phép AI tự ý đăng phản hồi công khai khi chưa được người có thẩm quyền phê duyệt.

### F. Dashboard và báo cáo
Đề xuất các chỉ số:

- Tổng số đánh giá.
- Điểm đánh giá trung bình.
- Số lượng đánh giá theo số sao.
- Tỷ lệ tích cực / trung lập / tiêu cực.
- Số đánh giá chưa xử lý.
- Số phản ánh theo chủ đề.
- Khách sạn có nhiều đánh giá tiêu cực.
- Thời gian xử lý trung bình.
- Tỷ lệ phản ánh đã xử lý.
- Xu hướng đánh giá theo tuần/tháng.

Phải giải thích công thức tính của từng chỉ số.

## 7. THIẾT KẾ CƠ SỞ DỮ LIỆU

Đề xuất cấu trúc Database phù hợp.

Nghiên cứu tối thiểu các bảng:

- Hotels
- GoogleLocations
- Reviews
- ReviewAnalysis
- ReviewTopics
- ProcessingTickets
- TicketHistory
- ReplyDrafts
- ReplyApprovals
- Users
- AuditLogs

Với mỗi bảng, hãy trình bày:

- Tên trường.
- Kiểu dữ liệu.
- Khóa chính.
- Khóa ngoại.
- Ý nghĩa.
- Ràng buộc dữ liệu.

Lưu ý:
- Không lưu trùng đánh giá khi đồng bộ nhiều lần.
- Cần có cơ chế cập nhật đánh giá khi Google thay đổi dữ liệu.
- Lưu thời gian đồng bộ gần nhất.
- Có lịch sử thay đổi trạng thái.
- Phân biệt dữ liệu gốc và dữ liệu do AI phân tích.

## 8. KIẾN TRÚC KỸ THUẬT

Đề xuất kiến trúc tổng thể:

- Google Business Profile API.
- Backend Service.
- Database.
- AI Service.
- Scheduler / Background Job.
- Dashboard Frontend.
- A25 Hotel Hub Integration.

Phân tích trách nhiệm của từng thành phần.

Đề xuất công nghệ phù hợp với môi trường doanh nghiệp, nhưng không được mặc định Hub đang sử dụng công nghệ nào.

So sánh các phương án Backend, Frontend, Database và AI Service. Đưa ra phương án đề xuất cùng lý do lựa chọn.

## 9. THIẾT KẾ GIAO DIỆN

Đề xuất các màn hình:

1. Dashboard tổng quan.
2. Danh sách khách sạn.
3. Danh sách đánh giá.
4. Chi tiết đánh giá.
5. Phân tích AI.
6. Quản lý phiếu xử lý.
7. Quản lý phản hồi.
8. Báo cáo thống kê.
9. Quản lý người dùng và phân quyền.

Mô tả bố cục, thành phần, bộ lọc, thao tác và dữ liệu hiển thị của từng màn hình.

Ưu tiên giao diện đơn giản, dễ sử dụng với nhân viên CSKH.

## 10. BẢO MẬT VÀ PHÂN QUYỀN

Nghiên cứu các vai trò:

- Quản trị hệ thống.
- Quản lý CSKH.
- Nhân viên CSKH.
- Quản lý khách sạn.
- Bộ phận tiếp nhận xử lý.
- Người phê duyệt phản hồi.

Đề xuất quyền xem, tạo, sửa, phân công, phê duyệt và quản trị tương ứng.

Cần có Audit Log để truy vết thao tác.

## 11. KIỂM THỬ VÀ NGHIỆM THU

Hãy xây dựng kế hoạch QA/UAT bao gồm:

- Kiểm thử kết nối Google API.
- Kiểm thử đồng bộ dữ liệu.
- Kiểm thử phân trang.
- Kiểm thử chống trùng dữ liệu.
- Kiểm thử cập nhật đánh giá.
- Kiểm thử AI phân loại cảm xúc.
- Kiểm thử AI phân loại chủ đề.
- Kiểm thử độ chính xác của mức độ ưu tiên.
- Kiểm thử phân quyền.
- Kiểm thử phê duyệt phản hồi.
- Kiểm thử báo cáo.
- Kiểm thử hiệu năng.
- Kiểm thử bảo mật.

Đưa ra các test case mẫu theo bảng:

| ID | Chức năng | Tiền điều kiện | Các bước kiểm thử | Kết quả mong đợi | Mức độ ưu tiên |

Đề xuất tiêu chí nghiệm thu có thể đo lường được. Không tự đặt ra tỷ lệ chính xác như một kết quả đã đạt; nếu đưa mục tiêu đề xuất thì phải ghi rõ đó là mục tiêu cần thống nhất và kiểm chứng.

## 12. KẾ HOẠCH TRIỂN KHAI

Chia thành các giai đoạn:

- Giai đoạn 1: Khảo sát nghiệp vụ và xác minh nguồn dữ liệu.
- Giai đoạn 2: Phân tích yêu cầu và thiết kế BA.
- Giai đoạn 3: Thiết kế kiến trúc và Database.
- Giai đoạn 4: Xây dựng Prototype bằng dữ liệu mẫu.
- Giai đoạn 5: Kiểm thử nội bộ.
- Giai đoạn 6: Xin quyền API và tích hợp dữ liệu thật.
- Giai đoạn 7: Thí điểm tại một khách sạn.
- Giai đoạn 8: Đánh giá và nhân rộng.

Với từng giai đoạn, hãy xác định:
- Công việc.
- Người/bộ phận tham gia.
- Đầu ra bàn giao.
- Điều kiện hoàn thành.
- Rủi ro.
- Phụ thuộc.

## 13. CHI PHÍ VÀ TÍNH KHẢ THI

Phân tích các khoản chi phí có thể phát sinh:

- Google API.
- Google Cloud.
- Máy chủ Backend.
- Database.
- AI API.
- Lưu trữ dữ liệu.
- Bảo trì và vận hành.
- Phát triển phần mềm.
- Tích hợp Hub.

Không tự khẳng định dịch vụ miễn phí hoặc có phí nếu chưa kiểm tra bảng giá và điều kiện sử dụng hiện hành. Ghi rõ giả định và nguồn tham khảo.

## 14. YÊU CẦU VỀ CÁCH LÀM VIỆC

Không được trả lời tất cả bằng lý thuyết chung chung.

Hãy thực hiện theo từng giai đoạn:

**GIAI ĐOẠN 1 – NGHIÊN CỨU KHẢ THI NGUỒN DỮ LIỆU**

Chỉ tập trung vào:
- Google Business Profile API.
- Điều kiện truy cập.
- Các loại dữ liệu có thể lấy.
- Giới hạn API.
- Khả năng đồng bộ nhiều khách sạn.
- Rủi ro và phương án xử lý.
- Kết luận có khả thi hay không.

Sau khi hoàn thành Giai đoạn 1, hãy dừng lại và chờ tôi xác nhận trước khi chuyển sang Giai đoạn 2.

Ở mỗi giai đoạn:
- Phân biệt thông tin đã xác minh, giả định và đề xuất.
- Có nguồn tham khảo khi đưa ra thông tin kỹ thuật.
- Không bịa API, endpoint, quota hoặc tính năng.
- Không tự khẳng định đã kết nối hệ thống.
- Không yêu cầu tôi cung cấp mật khẩu hoặc thông tin xác thực.
- Nếu thiếu thông tin, hãy liệt kê rõ nội dung cần xác minh.
- Ưu tiên tài liệu chính thức của Google và tài liệu kỹ thuật của nhà cung cấp.
- Viết bằng tiếng Việt, trình bày rõ ràng, có bảng khi cần thiết.

## 15. KẾT QUẢ ĐẦU TIÊN CẦN TRẢ VỀ

Hãy bắt đầu ngay với:

**BÁO CÁO NGHIÊN CỨU KHẢ THI – PHƯƠNG ÁN XÂY DỰNG A25 GOOGLE REVIEW MANAGEMENT TOOL SỬ DỤNG GOOGLE BUSINESS PROFILE API.**

Báo cáo phải có kết luận rõ ràng:

1. Có thể thực hiện được không?
2. Điều kiện tiên quyết là gì?
3. Có thể lấy dữ liệu đánh giá của nhiều khách sạn không?
4. Những giới hạn quan trọng là gì?
5. Có thể làm Prototype trước khi kết nối tài khoản thật không?
6. Những việc A25 cần chuẩn bị tiếp theo là gì?

Không chuyển sang viết code khi chưa hoàn thành phân tích và chưa có xác nhận của tôi.