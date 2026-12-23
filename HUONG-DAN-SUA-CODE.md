# Hướng dẫn sửa code GB

Mỗi chức năng là một thư mục trong `src/features/`. Muốn sửa gì thì tìm thư mục đó trước, mọi thứ liên quan nằm chung một chỗ:

| Trong thư mục | Là gì |
|---|---|
| `views/*.ejs` | Giao diện (HTML) |
| `public/js`, `public/css` | Code và màu sắc chạy trên trình duyệt |
| `*.routes.js`, `*.api.js` | Nhận yêu cầu từ trình duyệt / app |
| `*.webhook.js` | Nhận dữ liệu từ Facebook, Viettel, J&T, ngân hàng gửi về |
| Các file `.js` còn lại | Xử lý chính (đọc/ghi database, gọi API ngoài) |

## Muốn sửa gì thì mở đâu

| Muốn sửa | Thư mục | File chính |
|---|---|---|
| Trang chốt đơn, live | `features/live` | `views/loadcomment.ejs`, `public/js/loadcomment.js`, `liveComment.routes.js` |
| Trang đọc bình luận | `features/live` | `views/readcomment.ejs`, `public/js/readcomment.js` |
| Quay thưởng | `features/live` | `public/js/lucky.js`, `public/quay.html`, `lucky.api.js` |
| Khung chat | `features/chat` | `public/js/chat-*.js`, `public/css/chat.css`; gửi tin: `chatDeliveryService.js` |
| Khách hàng, nhãn, SĐT | `features/customers` | `views/khachhang.ejs`, `public/js/khachhang.js`, `customer.routes.js` |
| Danh sách đơn, trang hành trình cho khách | `features/orders` | `views/donhang.ejs`, `views/journey.ejs`, `order.routes.js` |
| Cảnh báo khi khách có đơn vấn đề | `features/orders` | `orderProblemGuard.js` |
| Viettel Post | `features/viettel` | `viettel.routes.js`, `viettelCreateOrder.js`, `viettelOrderEdit.js` |
| J&T | `features/jt` | `jtExpressService.js`; người gửi, ghi chú, tên hàng: `jtLabelConfig.js` |
| Hãng lên đơn mặc định | `features/shipping-accounts` | `shippingAccounts.js` |
| Mẫu tem in, tên máy in | `features/print` | `labelHtml.js` (tem Viettel, J&T), `labelService.js` (tem Gia Bảo) |
| Tin báo giao hàng, chăm sóc đơn | `features/order-care` | `shipmentAlertContent.js` (nội dung tin), `zaloShipmentAlerts.js` |
| Zalo: kết nối, kết bạn, chat | `features/zalo` | `zaloConnection.js`, `zaloFriendQueue.js`, `zaloCustomerChat.js` |
| Giờ được phép kết bạn Zalo | `features/zalo` | `zaloFriendHours.js` |
| Facebook: token, webhook | `features/facebook` | `pageTokenService.js`, `streamlabsPageToken.js`, `facebook.webhook.js` |
| Ngân hàng, QR chuyển khoản | `features/bank` | `bankNotifyParser.js` (đọc thông báo), `chatPayments.js` (QR trong chat) |
| Trang quản trị, báo cáo | `features/admin` | `views/adminDashboard.ejs`, `public/js/admin-dashboard.js` |
| Đăng nhập, đăng ký, hồ sơ | `features/account` | `loginController.js`, `registerController.js` |
| Thông báo đẩy điện thoại | `features/notifications` | `fcm.js` |
| Điện nước | `features/diennuoc` | `views/diennuoc.ejs`, `diennuoc.routes.js` |

## Phần dùng chung

| Muốn sửa | File |
|---|---|
| Menu trên cùng | `src/views/header/menu.ejs` |
| Danh sách JS/CSS tải ở mọi trang | `src/views/headerafterlogin.ejs`, `src/views/footer.ejs` |
| Quét QR, lên đơn, in tem, chi tiết đơn (mở được ở mọi trang) | `src/views/header/`, mỗi việc một file |
| Màu sắc chung, sáng/tối | `src/public/css/theme.css`, `style.css` |
| Địa chỉ web, ID app Facebook, phiên bản Graph API, ID 2 page | `src/configs/constants.js` |
| Mật khẩu, khóa API | `.env` |
| Danh sách trang và link | `src/routes/pages.routes.js` |
| Trang nào chỉ admin được vào | `src/middleware/routePermissions.js` |
| Kết nối database | `src/configs/DBConnection.js` |

Các file `.js` trong `src/views/header/` được ghép vào một thẻ `<script>` chung, nên **không** thêm thẻ `<script>` vào chúng.

## Cách tìm chỗ cần sửa

1. Trên trang web, chép một đoạn chữ gần chỗ cần sửa, ví dụ `Đã chọn J&T`.
2. Trong VS Code bấm `Ctrl+Shift+F`, dán vào. File hiện ra là chỗ cần sửa.
3. Muốn biết nút bấm gọi đi đâu: tìm `url:` hoặc `fetch(` trong file JS, lấy đường dẫn (ví dụ `/checkaddress`) rồi tìm tiếp đường dẫn đó để ra code server.

## Sau khi sửa

1. Kiểm tra cú pháp file `.js`: `node --check đường-dẫn-file` (không hiện gì là đúng).
2. File trong `public/` có hiệu lực ngay. Nếu trình duyệt còn bản cũ, tìm tên file trong các file `.ejs` rồi đổi số sau `?v=`.
3. Mọi file khác (`.ejs`, code server, `.env`): chạy `pm2 restart gb`, rồi xem lỗi bằng `pm2 logs gb`.
4. Hỏng thì trả một file về bản đã commit gần nhất: `git checkout -- đường-dẫn-file` (mất mọi thay đổi chưa commit của file đó).

## Đổi page Facebook

ID page còn được chép trong code trình duyệt. Tìm `223266991771270` (page 1) và `102116919355833` (page 2) bằng `Ctrl+Shift+F` rồi thay ở mọi file tìm thấy.

## Thêm chức năng mới

Tạo thư mục `src/features/ten-chuc-nang/`. Thư mục con `views/` và `public/` được nhận tự động sau khi restart. File `*.routes.js` cần khai báo thêm trong `src/routes/web.js`. Tên file `.ejs` và link `/js`, `/css` không được trùng với chức năng khác.
