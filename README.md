# pm-skill

Công cụ PM của dự án "Vườn Nhỏ" (`Shine201194/happy-farm`): phiên PM trực chạy `scripts/pm-run.mjs` mỗi giờ (kéo code mới, rồi `pm-tick`: test PR cô lập, cổng merge, mở/archive phiên review, nhắc hạn, tổng kết ngày).

- Hướng dẫn đầy đủ: [`docs/PM.md`](docs/PM.md).
- Cần bản clone repo game ở `../happy-farm` (hoặc đặt `PM_GAME_DIR`).
- Phiên PM chat mới chạy `node scripts/pm-handover.mjs` để biết tình hình (chỉ đọc).
- Chạy: Node ≥ 22, không dependency. Test: `npm ci && npm test`.
