# pm-skill

Công cụ PM của dự án "Vườn Nhỏ" (`Shine201194/happy-farm`): phiên PM trực chạy `scripts/pm-tick.mjs` mỗi 30 phút (test PR cô lập, cổng merge, mở/archive phiên review, nhắc hạn, tổng kết ngày).

- Hướng dẫn đầy đủ: [`docs/PM.md`](docs/PM.md).
- Cần bản clone repo game ở `../happy-farm` (hoặc đặt `PM_GAME_DIR`).
- Chạy: Node ≥ 22, không dependency. Test: `npm ci && npm test`.
