# TAOChoice Awards 2026 — trang bình chọn

## Chạy

Bấm đúp `start.bat` (hoặc gõ `node server.js`). Cần Node.js 22.13 trở lên, không phải cài thêm gì.

- Trang bình chọn: http://localhost:3000
- Trang quản trị: http://localhost:3000/admin

Tài khoản quản trị: `admin`, mật khẩu đặt trong `seed/users.json` (xem phần Tài khoản). Đổi mật khẩu quản trị ở tab **Cài đặt**.

Người khác trong cùng mạng vào bằng `http://<địa-chỉ-IP-máy-này>:3000`. Đổi cổng bằng biến môi trường `PORT`; chỉ cho máy này truy cập bằng `HOST=127.0.0.1`.

## Trang quản trị

| Tab | Việc làm được |
| --- | --- |
| Kết quả | Điểm (chọn − không chọn) từng đề cử theo hạng mục, tổng số phiếu, tiến độ bình chọn của từng tài khoản |
| Đề cử | Đổi ảnh, tên, mô tả từng đề cử; sửa tên/mô tả hạng mục; thêm hoặc xoá đề cử |
| Tài khoản | Tạo tài khoản (từng cái hoặc hàng loạt), sửa tên đăng nhập / tên hiển thị, đặt mật khẩu mới, xoá; xem ai còn dùng mật khẩu mặc định; đồng bộ từ `seed/users.json` |
| Cài đặt | Mở/đóng cổng bình chọn, đổi mật khẩu quản trị, xoá toàn bộ phiếu (sau khi chạy thử) |

## Tài khoản

`seed/users.json` liệt kê tài khoản cần có: quản trị viên, người dùng có tên, và nhóm khách `user1`, `user2`, ... (số lượng ở `guests.count`).

- Máy chủ đọc file mỗi lần khởi động. Đang chạy mà muốn áp dụng ngay thì bấm **Đồng bộ** ở tab Tài khoản.
- File chỉ dùng để **thêm** tài khoản. Mỗi tên đăng nhập trong file được tạo đúng một lần, với mật khẩu `defaultPassword`.
- Đổi tên, đặt mật khẩu mới, xoá: làm ở tab Tài khoản. File không ghi đè, và không tạo lại tài khoản đã đổi tên hay đã xoá.
- Tài khoản đang dùng mật khẩu do file hoặc quản trị viên đặt được đánh dấu "Mặc định". Khi đăng nhập trang bình chọn, người dùng được mời đặt mật khẩu riêng (có nút "Để sau"; nhắc lại ở phiên trình duyệt sau cho đến khi đổi).
- Quản trị viên đặt mật khẩu mới cho ai thì người đó bị đăng xuất và lại được mời đổi khi đăng nhập.

## Quy tắc bình chọn

- Phải đăng nhập bằng tài khoản do quản trị viên tạo.
- Với mỗi đề cử có hai cách bầu: **TAO chọn** (+1 phiếu) hoặc **TAO không chọn** (−1 phiếu). Điểm của đề cử = số phiếu chọn − số phiếu không chọn.
- Bình chọn theo **lượt**, tính riêng từng hạng mục. Lượt bắt đầu từ phiếu đầu tiên bầu ở hạng mục và kéo dài 4 giờ; hết 4 giờ thì lượt mới bắt đầu.
- Trong một lượt, ở mỗi hạng mục một tài khoản được "TAO chọn" tối đa 4 đề cử khác nhau và "TAO không chọn" 1 đề cử. Đề cử đã "chọn" thì không "không chọn" được trong cùng lượt, và ngược lại. Hạng mục ít đề cử áp dụng y như vậy (ví dụ 2 đề cử: chọn tối đa 2, không chọn 1 nhưng không trùng với đề cử đã chọn).
- Phiếu đã bầu không rút lại hay đổi được.
- Tài khoản quản trị không bình chọn. Người bình chọn chỉ thấy phiếu của chính mình, không thấy điểm tổng.
- Cấu hình bằng biến môi trường: `VOTE_COOLDOWN_HOURS` (độ dài một lượt, mặc định 4), `VOTE_UP_PER_ROUND` (số phiếu "TAO chọn" mỗi lượt, mặc định 4), `VOTE_DOWN_PER_ROUND` (số phiếu "TAO không chọn" mỗi lượt, mặc định 1).

## Dữ liệu

- `seed/nominees.json`: danh sách hạng mục và đề cử lấy từ `Nominees/Đề cử vòng 1 TaoChoice Awards 2026.xlsx`. Chỉ được nạp một lần, khi cơ sở dữ liệu còn trống.
- `data/taochoice.db`: tài khoản, phiếu bầu, nội dung đề cử. `data/uploads/`: ảnh đề cử.
- Sao lưu: chép cả thư mục `data/`. Làm lại từ đầu: tắt máy chủ rồi xoá thư mục `data/`.

## Khi đưa lên Internet

Đặt sau một reverse proxy có HTTPS. Đặt `TRUST_PROXY=1` để giới hạn đăng nhập sai tính theo IP thật của người dùng (đọc từ `True-Client-IP` / `X-Forwarded-For`).
