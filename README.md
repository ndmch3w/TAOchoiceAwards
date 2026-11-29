# TAOChoice Awards 2026 — trang bình chọn

## Chạy

Bấm đúp `start.bat` (hoặc gõ `node server.js`). Cần Node.js 22.13 trở lên, không phải cài thêm gì.

- Trang bình chọn: http://localhost:3000
- Trang quản trị: http://localhost:3000/admin

Lần chạy đầu tiên, máy chủ tạo tài khoản `admin` với mật khẩu ngẫu nhiên, in ra cửa sổ dòng lệnh và lưu ở `data/admin-password.txt`. Đăng nhập rồi đổi mật khẩu ở tab **Cài đặt** (tệp đó sẽ tự xoá).

Người khác trong cùng mạng vào bằng `http://<địa-chỉ-IP-máy-này>:3000`. Đổi cổng bằng biến môi trường `PORT`; chỉ cho máy này truy cập bằng `HOST=127.0.0.1`.

## Trang quản trị

| Tab | Việc làm được |
| --- | --- |
| Kết quả | Số phiếu từng đề cử theo hạng mục, tổng số phiếu, tiến độ bình chọn của từng tài khoản |
| Đề cử | Đổi ảnh, tên, mô tả từng đề cử; sửa tên/mô tả hạng mục; thêm hoặc xoá đề cử |
| Tài khoản | Tạo từng tài khoản hoặc tạo hàng loạt, cấp lại mật khẩu, xoá tài khoản |
| Cài đặt | Mở/đóng cổng bình chọn, đổi mật khẩu quản trị, xoá toàn bộ phiếu (sau khi chạy thử) |

## Quy tắc bình chọn

- Phải đăng nhập bằng tài khoản do quản trị viên tạo.
- Ở mỗi hạng mục, mỗi lượt một tài khoản bầu 1 phiếu cho 1 đề cử. Sau 4 giờ kể từ lần bầu gần nhất ở hạng mục đó, tài khoản được bầu thêm 1 phiếu (cho đề cử cũ hoặc đề cử khác).
- Phiếu đã bầu không rút lại hay đổi được.
- Tài khoản quản trị không bình chọn. Người bình chọn chỉ thấy số phiếu của chính mình, không thấy tổng số phiếu.
- Đổi thời gian chờ bằng biến môi trường `VOTE_COOLDOWN_HOURS` (mặc định 4).

## Dữ liệu

- `seed/nominees.json`: danh sách hạng mục và đề cử lấy từ `Nominees/Đề cử vòng 1 TaoChoice Awards 2025.xlsx`. Chỉ được nạp một lần, khi cơ sở dữ liệu còn trống.
- `data/taochoice.db`: tài khoản, phiếu bầu, nội dung đề cử. `data/uploads/`: ảnh đề cử.
- Sao lưu: chép cả thư mục `data/`. Làm lại từ đầu: tắt máy chủ rồi xoá thư mục `data/`.

## Khi đưa lên Internet

Đặt sau một reverse proxy có HTTPS. Đặt `TRUST_PROXY=1` để giới hạn đăng nhập sai tính theo IP thật của người dùng (đọc từ `True-Client-IP` / `X-Forwarded-For`).
