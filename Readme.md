# 🎧 Treo Voice 24/7 — v8 "Boss Edition"

Bot Discord treo voice 24/7 kết hợp quản trị server (xử phạt, AutoMod, chào mừng thành viên, bảng điều khiển `/menu` và web dashboard), tối ưu RAM cho Render Free.

---

## ✨ Tính năng chính

- **🎧 Treo Voice 24/7**: Hỗ trợ nhiều bot chạy song song (`TOKEN_1` – `TOKEN_25`), mỗi bot treo 1 phòng/server, tự nối lại khi rớt mạng hoặc bị kick, tự khôi phục phòng sau khi restart/redeploy.
- **🎛️ Bảng điều khiển `/menu`**: Giao diện menu chọn trang và nút bấm trực quan (**Treo phòng**, **Rời phòng**, **Làm mới**). Trang **⚙️ Cài đặt** cho phép chọn kênh log, kênh chào mừng và auto-role ngay bằng menu.
- **🔨 Xử phạt & Quản lý**: `/kick`, `/ban`, `/unban`, `/timeout`, `/untimeout`, `/warn`, `/warnings`, `/clearwarns`, `/purge`, `/lock`, `/unlock`, `/slowmode`, `/role`, `/nick`, `/say`, `/announce`. Tự kiểm tra thứ bậc role, không cho tác động lên bot hoặc Chủ server.
- **🤖 AutoMod gốc của Discord**: `/automod` (`spam`, `links`, `mentions`, `keywords`, `xem`, `tat`) chạy trực tiếp trên hệ thống Discord, không tốn tài nguyên bot.
- **⚙️ Cấu hình & Thông tin**: `/setup` (`logs`, `welcome`, `autorole`, `warnlimit`, `show`), `/userinfo`, `/serverinfo`, `/avatar`, `/status`, `/system`, `/invite`, `/ping`, `/help`.
- **👑 Lệnh Chủ bot**: `/listtreo`, `/servers`, `/broadcast`, `/log`, `/restart`.
- **💾 Lưu trữ bền vững**: Lưu danh sách phòng treo, cảnh cáo và cài đặt server dưới dạng JSON vào 1 kênh Discord riêng tư (`DATA_CHANNEL_ID`), không bị mất khi Render restart.
- **🌐 Web Dashboard**: Giao diện theo dõi trạng thái ở `/` (kèm `/api/status` và `/health`), tự ping giữ Render Free luôn thức.
- **🔒 Bảo mật**: Chỉ Admin / Chủ server mới dùng được lệnh và nút bấm; token luôn được che thành `[TOKEN]` trong log.

---

## 📁 Cấu trúc thư mục

```text
.
├── index.js
├── package.json
└── README.md
```

---

## 🚀 Hướng dẫn deploy trên Render

1. Tạo một **Web Service** mới trên Render kết nối với repository này.
2. Cấu hình **Build & Start**:
   - **Language**: `Node` (Node `>=22.12.0 <25`)
   - **Build Command**: `npm install`
   - **Start Command**: `node index.js`
3. Thêm các **Environment Variables** trong mục **Environment**:

| Biến | Bắt buộc | Mô tả |
| :--- | :---: | :--- |
| `TOKEN_1` | ✅ | Token của bot chính |
| `DATA_CHANNEL_ID` | Khuyên dùng | ID kênh chữ riêng tư để lưu dữ liệu (phòng treo, cảnh cáo, cài đặt) |
| `TOKEN_2` … `TOKEN_25` | Tuỳ chọn | Token bot phụ nếu muốn treo nhiều phòng cùng lúc trong 1 server |
| `ENABLE_MEMBERS` | Tuỳ chọn | Đặt `1` để bật chào mừng thành viên mới & auto-role |
| `DASHBOARD_KEY` | Tuỳ chọn | Mật khẩu tự đặt để xem danh sách phòng chi tiết trên web (`/?key=...`) |
| `OWNER_IDS` | Tuỳ chọn | ID tài khoản Discord chủ bot (cách nhau dấu phẩy; mặc định bot tự nhận) |
| `AUTO_JOIN` | Tuỳ chọn | Danh sách ID phòng voice luôn tự vào khi khởi động (cách nhau dấu phẩy) |

*(Render tự cấp sẵn `PORT` và `RENDER_EXTERNAL_URL`, không cần thêm thủ công.)*

---

## 🛠️ Cấu hình bên Discord

1. **Discord Developer Portal**:
   - Lấy Bot Token dán vào `TOKEN_1` trên Render.
   - Nếu bật `ENABLE_MEMBERS=1`, hãy bật **Server Members Intent** trong mục **Bot → Privileged Gateway Intents**.
   - Mời bot chính với quyền **Administrator** (hoặc dùng link trong `/invite` để cấp đủ quyền). Bot phụ chỉ cần **View Channel** và **Connect**.
2. **Kênh lưu dữ liệu (`DATA_CHANNEL_ID`)**:
   - Tạo 1 kênh chữ **riêng tư** (không dùng chung với kênh log cho thành viên/mod xem).
   - Cấp cho bot chính 4 quyền: *View Channel*, *Send Messages*, *Attach Files*, *Read Message History*.
   - Copy ID kênh này dán vào biến `DATA_CHANNEL_ID` trên Render.
3. **Cài đặt trong server**:
   - Dùng `/menu` → **⚙️ Cài đặt** (hoặc `/setup`) để chọn kênh nhật ký (`logs`), kênh chào mừng (`welcome`), `autorole` và giới hạn cảnh cáo (`warnlimit`).
