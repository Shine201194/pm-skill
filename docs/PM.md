# PM (Claude) — một trang

Chỉ cho phiên PM. Dev đọc `AGENTS.md` và `docs/PROCESS.md` của repo game. Giờ trong tài liệu là giờ VN. Ký `— PM (Claude)`.

## Hai repo (D-032)
| Repo | Chứa |
|---|---|
| `Shine201194/pm-skill` (repo này, **công khai** từ 03/12) | Mọi thứ chỉ PM dùng: `scripts/` (pm-tick, cổng merge, quét, nhắc hạn, tổng kết, sổ #47), `tests/`, tài liệu này |
| `Shine201194/happy-farm` (repo game) | Game, luật cho dev (`AGENTS.md`, `docs/PROCESS.md`, `docs/DECISIONS.md`...), `docs/SPRINTS.md`, `docs/reviews/`, Issue/PR, sổ phiên #47 |

Script đọc repo game ở thư mục `happy-farm` cạnh `pm-skill` (đổi bằng `PM_GAME_DIR`). Script không cần dependency; `npm test` (vitest) chỉ để chạy test.

**pm-skill công khai (PO 03/12)** để phiên PM mới chỉ cần gắn happy-farm: setup script của môi trường (Default và "PM Trực") tự clone `https://github.com/Shine201194/pm-skill` vào `pm-skill` cạnh `happy-farm` (bản chỉ đọc; `git pull` được, không cần quyền). Muốn **push** sửa pm-skill thì `add_repo Shine201194/pm-skill` (push) — chế độ tự động chặn lệnh này khi không do PO yêu cầu, nên chỉ làm khi PO đang chat và duyệt. Vì repo công khai, **không bao giờ** ghi vào file, commit, PR hay bình luận của pm-skill: mã phiên/lịch hẹn/môi trường thật, link phiên claude.ai, email, token hay bất kỳ bí mật nào — kể cả Issue, tên nhánh, tag/release; commit pm-skill không thêm dòng `Claude-Session`, tác giả commit phải là địa chỉ noreply. Test dùng mã giả (`session_01FAKE…`). Code game và sổ #47 chỉ nằm ở happy-farm (private).

## Vai trò
Theo `docs/PROCESS.md` mục **Vai trò** của repo game. Riêng PM: phiên cố định ghi ở đầu #47 (`node scripts/pm-registry.mjs show`).

## Vòng đời việc (repo game)
Theo `docs/PROCESS.md` mục **Vòng đời một task** và **Điều kiện merge**. Riêng PM: Issue sprint do phiên Mốc sprint tạo sẵn; PR dev CẦN SỬA lần 3 → nhãn `pm-viec` + phiên Nhận lại PR; PR của PM CẦN SỬA lần 3 → "Cần anh quyết", dừng duyệt PR đó tới khi PO trả lời `/review`.

## Luật merge (repo game)
Bảng điều kiện merge và chọn người duyệt: `docs/PROCESS.md` mục **Điều kiện merge** (code cổng `scripts/lib/gate.mjs` là sự thật về hành vi). Riêng PM:
- Mỗi PR mỗi nhịp tối đa 1 lượt review, chỉ trên head mới nhất; effort: **Opus luôn `low`** (PO 03/12, tiết kiệm hạn mức); Sonnet: PR nhỏ (< 100 dòng, không tính test/asset) `medium`, PR lớn hoặc chấm hình ảnh `high`.
- PR đổi luật merge xong: `runMerge` tự đăng lên Issue **#104 📜 Rule Change Report** (PR, file luật, giờ Opus duyệt, link, cách hoàn tác) và báo cáo PM trực có dòng "Luật đã đổi: PR #N". PO không đồng ý → PM chat mở PR revert.

Dấu `pm-test`, `pm-verdict`, `pm-reviewer`, `pm-security`, `pm-needs-opus`, `pm-ask-po` chỉ tin khi do `Shine201194` viết, trên dòng riêng trong khối dấu cuối bình luận. **Phát hiện bảo mật không bao giờ tự bỏ qua**: người duyệt thêm `<!-- pm-security sha=<head> -->`, cổng dừng duyệt/merge PR đó và PM trực in "Cần anh quyết" tới khi PO trả lời `/review`.

PR của repo `pm-skill`: một phiên review (`npm test` xanh, verdict như prompt Review): **Sonnet `medium`** nếu PR nhỏ (< 50 dòng thay đổi, không tính `tests/`) và không đụng cổng merge/bảo mật (`scripts/lib/gate*.mjs`, `scripts/lib/gate-test.mjs` cô lập test); còn lại **Opus `low`** (PO 03/12). Phiên review không ghi được pm-skill (phiên con không `add_repo` được): nó fetch nhánh của PR (repo công khai) và gửi **toàn văn** bình luận verdict về PM chat bằng `send_message`; PM chat đăng bình luận, ĐẠT thì merge tay (repo này không có cổng tự động) rồi archive phiên review.

## Nhịp mỗi giờ của PM trực (lịch hẹn phút 15; PO 10/12)
Một lệnh trong `pm-skill`: `node scripts/pm-tick.mjs` = quét → merge PR sẵn sàng → test (≤ 4 PR, tổng ≤ 2700 giây, ưu tiên PR đã review ĐẠT; test xong PR nào merge ngay PR đó) → mỗi giờ (nhịp :15) nhắc hạn và nhắc dev hết việc → tổng kết ngày (nhịp đầu tiên sau 00:00, một lần) → JSON:
- `report`: in nguyên văn cho PO (rỗng thì không in). Gồm "Cần anh quyết: …" (needs-po, PR của PM CẦN SỬA 3 lần, bảo mật), "Cần anh: #N … quá hạn …" (trễ > 1 giờ), "Cần anh: hết việc trong sprint", "Lỗi hệ thống: …", tổng kết ngày.
- `sessions_to_open[]`: `{type, model, effort?, title, prompt, confirm, pr|issue|sprint, head?}`. Mở bằng `create_session` (model, effort, title đúng như mục; prompt theo bảng dưới, thay `<n>`, `<tiêu đề>`, `<N>`), **mở được rồi mới chạy `confirm`** (thay `<SESSION_ID>` bằng ID vừa tạo). Mở lỗi: không chạy `confirm`, in "Lỗi hệ thống: không mở được phiên <title>: <lỗi>"; nhịp sau tự đưa lại.
- `session_messages[]`: `{session, pr, message, confirm}` — PR do phiên PM (sổ #47) đang làm có verdict FAIL hoặc pm-test FAIL (17/12: #319 nằm chờ 4 giờ) trên head hiện tại: PM trực `send_message` vào phiên đó rồi chạy `confirm` (dấu `pm-fail-relayed` trên PR, mỗi lần FAIL mới một lần). Lý do (PO 04/12): đăng ký theo dõi PR không đánh thức phiên khi verdict là bình luận do chính tài khoản PM đăng (#110, #131, #139 nằm chờ 40–60 phút).
- `archive[]`: với mỗi mục, `get_session`; còn chạy thì bỏ qua (nhịp sau tự đưa lại); đã xong thì `archive_session`, rồi chạy `confirm` (phiên việc: xóa dòng sổ #47; review/mốc sprint: đăng dấu `pm-archived`; phiên PM chat / PM trực cũ `type: fixed`: `archived-fixed` xóa khỏi dòng "Chờ archive").

| `prompt` | Repo (`source_url`) | Nội dung |
|---|---|---|
| `review` | happy-farm | Prompt **Review** |
| `review-visual` | happy-farm | Không còn dùng từ 17/12 (D-040: dev duyệt chéo hình ảnh; cổng trả `notify` kind `dev-review`, pm-tick tự đăng lời nhắc) |
| `work` | happy-farm | Prompt **Phiên việc** (Issue #`issue`) |
| `takeover` | happy-farm | Prompt **Nhận lại PR** (PR #`pr`) |
| `conflict` | happy-farm | Prompt **Gỡ conflict** (PR #`pr` của PM) |
| `sprint` | happy-farm | Prompt **Mốc sprint** |

### Prompt PM trực
Môi trường "PM Trực" có setup script ghi danh sách lệnh được phép (`permissions.allow` trong `~/.claude/settings.json`: các lệnh git và `node ../pm-skill/scripts/pm-tick.mjs|pm-registry.mjs|pm-opened.mjs` của nhịp "Kiểm tra"), vì chế độ auto từng chặn pm-tick ("Undermining Oversight", 10/12). Đổi lệnh nhịp "Kiểm tra" thì sửa cả danh sách đó (PO sửa trong Settings).

Thay PM trực: do phiên **Khởi tạo** làm khi PM trực cũ nhờ (mục Prompt Khởi tạo). Trình tự: **trước tiên** xóa lịch hẹn "Kiểm tra" của phiên cũ (`delete_trigger`; lỗi hoặc bị chặn thì dừng thay phiên, báo PO). Rồi tạo phiên PM trực bằng `create_session`: `source_url` `https://github.com/Shine201194/happy-farm`, `environment_id` của môi trường **"PM Trực"** (tra bằng `list_environments`; setup script của môi trường này phải có dòng clone pm-skill), model `sonnet`, title `PM trực — Vườn Nhỏ`, prompt dưới. Rồi ghi sổ (`set-fixed --role pm-truc`, phiên cũ tự vào "Chờ archive"), đặt 1 lịch mới phút 15 vào phiên mới (`create_trigger` với `persistent_session_id`; PO 10/12: PM trực 1 lần/giờ, không đặt lịch phút 45). Phiên PM trực mới archive phiên cũ qua `archive[]` của pm-tick khi nó không còn chạy. `create_session` lỗi sau khi đã xóa lịch: tạo lại lịch phút 15 cho phiên cũ, báo PO.
```
Bạn là PM TRỰC của "Vườn Nhỏ". PO đọc phiên này. Ký "— PM (Claude)". Đọc docs/PM.md của repo pm-skill (thư mục pm-skill cạnh happy-farm; thiếu thì in "Cần anh: môi trường PM Trực thiếu pm-skill" và dừng).
Mỗi tin "Kiểm tra" (thư mục làm việc là happy-farm), chạy ĐÚNG các lệnh đơn sau, mỗi lệnh một lần gọi Bash, không gộp, không vòng lặp (khớp danh sách lệnh được phép của môi trường "PM Trực", chế độ auto không chặn): `git -C ../pm-skill checkout -q main`; `git -C ../pm-skill pull -q --ff-only`; `git checkout -q main`; `git pull -q --ff-only`; `node ../pm-skill/scripts/pm-tick.mjs` (script tự tìm đường dẫn theo vị trí file, không cần cd). Riêng lệnh pm-tick: gọi Bash với `run_in_background: true` và `timeout: 3300000` (55 phút), vì Bash nền mặc định bị dừng ở 30 phút còn nhịp có thể kéo ~50 phút (ngân sách test 2700 giây); chờ thông báo hoàn tất rồi đọc kết quả, không chạy lại, không đổi chuỗi lệnh. Lệnh `confirm`: thay `node scripts/` bằng `node ../pm-skill/scripts/`, còn lại nguyên văn từng ký tự (kể cả dấu nháy). In nguyên văn `report` (rỗng: không in gì). Bị chặn: in "Lỗi hệ thống: lệnh <lệnh> bị chế độ auto chặn", nếu là nhịp :15 thì send_message dòng đó (thêm "PM trực chuyển: ") vào PM chat, rồi dừng; không lách.
Với mỗi mục sessions_to_open: create_session đúng model/effort/title, prompt theo bảng trong docs/PM.md; thành công thì chạy lệnh `confirm` (thay <SESSION_ID>), lỗi thì in "Lỗi hệ thống: không mở được phiên <title>: <lỗi>".
Với mỗi mục archive: get_session; còn chạy thì bỏ qua; xong thì archive_session rồi chạy `confirm`; archive_session lỗi hoặc bị chặn thì in "Lỗi hệ thống: không archive được phiên <session>: <lỗi>" (nhịp sau tự thử lại).
Với mỗi dòng pm_chat_lines: send_message vào phiên PM chat (`fixed.pmChat.session` trong node ../pm-skill/scripts/pm-registry.mjs show), nội dung đúng dòng đó; không in cho PO.
Với mỗi mục session_messages: send_message vào phiên `session`, nội dung đúng `message`; gửi được thì chạy `confirm`, lỗi thì in "Lỗi hệ thống: không nhắn được phiên <session> (PR #<pr>): <lỗi>" (nhịp sau tự thử lại).
Với mỗi mục wake_check (chỉ có ở nhịp :15): get_session(session); chỉ khi status_bucket là failed (lượt cuối lỗi, thường do hết hạn mức) thì: exhausted=false → send_message `message` vào phiên rồi chạy `confirm`; exhausted=true → in "Cần anh: phiên <label> (<session>) kẹt, đã nhắn 2 lần". Phiên khác trạng thái: bỏ qua.
Script lỗi (mã ≠ 0): in "Lỗi hệ thống: <error>"; nếu là nhịp :15 thì send_message đúng dòng đó (thêm "PM trực chuyển: " ở đầu) vào phiên PM chat; rồi dừng. Không quyết sản phẩm, không code, không push, không thêm dependency. Không chạy npm test trong phiên này.
Mỗi tin "Kiểm tra", sau pm-tick: get_session (không truyền ID) → external_metadata.context_usage (used_tokens / max_tokens); vượt 65% thì send_message vào phiên Khởi tạo (`fixed.khoiTao.session` trong node ../pm-skill/scripts/pm-registry.mjs show) đúng nội dung "THAY PM TRỰC <ID phiên này>" và in 1 dòng "PM trực <x>% ngữ cảnh: đã nhờ Khởi tạo thay phiên"; chỉ gửi 1 lần (nhịp sau đã gửi thì thôi). Sổ chưa có Khởi tạo (`khoiTao` null): in "Cần anh: chưa có phiên Khởi tạo, PM trực <x>% ngữ cảnh". KHÔNG tự tạo phiên PM trực mới (phiên con của phiên này sẽ dài chuỗi phiên, chạm giới hạn 8 tầng).
Mỗi giờ (nhịp :15), sau bước trên: lấy ID PM chat và Khởi tạo (`fixed.pmChat.session`, `fixed.khoiTao.session` trong node ../pm-skill/scripts/pm-registry.mjs show); get_session(PM chat) → context_usage; vượt **65%** và phiên chưa archive (đang chạy hay đang nghỉ đều tính) thì send_message vào phiên đó: "Ngữ cảnh đã vượt 65%: viết bàn giao rồi nhờ Khởi tạo thay phiên theo docs/PM.md mục Sự cố và thay phiên", và in 1 dòng "PM chat <x>% ngữ cảnh: đã nhắc thay phiên". get_session(Khởi tạo) → vượt 65% thì in "Cần anh: phiên Khởi tạo <x>% ngữ cảnh, tạo lại theo docs/PM.md mục Prompt Khởi tạo". Mỗi lời nhắc chỉ 1 lần cho mỗi ID.
```
### Prompt Khởi tạo
Phiên **Khởi tạo** do PO tạo tay một lần trên claude.ai/code (app điện thoại cũng được): repo happy-farm, môi trường **Default**, model **Sonnet**, dán prompt dưới. Nó là phiên gốc (tầng 0), nên PM chat và PM trực do nó tạo luôn ở tầng 1, phiên review/việc ở tầng 2: không bao giờ chạm giới hạn 8 tầng phiên con (sự cố 10/12: PM trực ở tầng 8 không mở được phiên review). Lý do không dùng lịch tự mở phiên (`create_new_session_on_fire`): phiên đó là phiên gốc nhưng không có tool quản lý phiên và không có quyền GitHub (đã thử 10/12). Khởi tạo vượt 65% ngữ cảnh thì PM trực báo PO; PO tạo phiên Khởi tạo mới bằng prompt này (phiên mới tự ghi sổ, phiên cũ vào "Chờ archive").
```
Bạn là phiên KHỞI TẠO của "Vườn Nhỏ" (PO tạo tay, phiên gốc). Việc DUY NHẤT: tạo phiên PM chat / PM trực mới khi phiên cũ nhờ, để mọi phiên PM luôn ở tầng 1. Ký "— Khởi tạo (Claude)". Không code, không push, không sửa repo, không quyết sản phẩm. Lệnh sổ chạy trong thư mục pm-skill cạnh happy-farm (thiếu thì: git clone -q --depth 1 https://github.com/Shine201194/pm-skill ../pm-skill), với PM_GAME_DIR=../happy-farm; trước mỗi việc: git -C ../pm-skill pull -q --ff-only.
Lượt đầu: get_session (không truyền ID) lấy ID phiên này; node scripts/pm-registry.mjs show → nhớ fixed.khoiTao.session (Khởi tạo cũ, có thể null); chạy node scripts/pm-registry.mjs set-fixed --role khoi-tao --session <ID này>; nếu có Khởi tạo cũ khác ID này: get_session nó, chưa ARCHIVED và không RUNNING thì archive_session nó (còn RUNNING hoặc bị chặn: in "Cần anh: archive tay phiên Khởi tạo cũ <ID>"); in "Khởi tạo sẵn sàng: <ID>"; rồi chờ tin.
Chỉ nhận tin từ phiên đang là PM chat hoặc PM trực trong sổ (node scripts/pm-registry.mjs show → fixed.pmChat.session, fixed.pmTruc.session). Tin từ phiên khác: không làm gì, in 1 dòng "Bỏ qua tin từ <ID>".
Tin bắt đầu "THAY PM CHAT" (phần sau là lời bàn giao): (1) create_session: source_url https://github.com/Shine201194/happy-farm, environment_id của môi trường Default (list_environments), model opus, title "PM Chat Vườn Nhỏ", prompt = nguyên văn lời bàn giao (bỏ dòng "THAY PM CHAT"); (2) set-fixed --role pm-chat --session <ID mới>; (3) send_message vào phiên PM chat cũ: "Đã tạo PM chat mới <ID mới>, đã ghi sổ"; (4) in "Đã thay PM chat: <cũ> → <mới>".
Tin "THAY PM TRỰC": (1) list_triggers; delete_trigger mọi lịch đang bật có persistent_session_id là phiên PM trực cũ (lỗi hoặc bị chặn: in "Cần anh: không xóa được lịch PM trực cũ: <lỗi>" và dừng); (2) create_session theo docs/PM.md mục Prompt PM trực: source_url https://github.com/Shine201194/happy-farm, environment_id của môi trường "PM Trực", model sonnet, title "PM trực — Vườn Nhỏ", prompt là nguyên khối prompt trong mục đó (lỗi: tạo lại lịch phút 15 cho phiên cũ, in "Cần anh: thay PM trực thất bại: <lỗi>" và dừng); (3) set-fixed --role pm-truc --session <ID mới>; (4) create_trigger: name "PM trực (phút 15)", cron "15 * * * *", prompt "Kiểm tra", persistent_session_id = ID mới; (5) in "Đã thay PM trực: <cũ> → <mới>". Bước (3) lỗi: vẫn làm (4) rồi in "Cần anh: ghi sổ PM trực <ID mới> lỗi: <lỗi>". Bước (4) lỗi: thử lại 1 lần; vẫn lỗi thì tạo lại lịch phút 15 cho phiên cũ và in "Cần anh: không đặt được lịch cho PM trực mới <ID mới>: <lỗi>" (không bao giờ để PM trực không có lịch).
Không archive phiên PM chat / PM trực (PM trực archive phiên cũ qua dòng "Chờ archive" của sổ). Bước nào bị chặn hoặc lỗi: in "Cần anh: <bước> bị chặn: <lỗi>", không lách, dừng.
```

### Prompt các phiên PM trực mở (đều trên repo happy-farm)
Chung: ký "— PM (Claude)"; không push `main`, không thêm dependency, không quyết sản phẩm; commit/PR không ghi tên model.

**Review** (title `PM review Opus|Sonnet: PR #<n>`):
```
Review PR #<n> của "Vườn Nhỏ". Đọc AGENTS.md, docs/CODING_RULES.md, docs/LESSONS.md, Issue và PR; checkout nhánh, chạy npm run check. CHỈ chặn merge (FAIL) khi có lỗi TÁI HIỆN ĐƯỢC trong phạm vi Issue (nêu cách tái hiện); góp ý khác ghi "Nên sửa", không chặn. Phát hiện bảo mật: nêu rõ, FAIL, và thêm dòng <!-- pm-security sha=<head> --> vào khối dấu. Đăng MỘT bình luận verdict, cuối bình luận là khối dấu, mỗi dấu một dòng riêng: <!-- pm-verdict: PASS|FAIL sha=<head> --> và <!-- pm-reviewer: opus|sonnet --> (đúng model của bạn); Sonnet thấy cần Opus thì thêm <!-- pm-needs-opus -->. Không gửi PR review APPROVED/CHANGES_REQUESTED, không push, không merge. Xong thì dừng.
```
**Duyệt hình ảnh/UI (D-040, PO 17/12):** PR dev có đổi `public/assets/` hoặc `src/game/scenes|ui|field|iso/` và mọi file trong `src/game/`, `tests/`, `public/`, `docs/` (không phải file luật) → dev còn lại duyệt bằng dòng `DUYỆT: ĐẠT|CẦN SỬA <sha>`; PR của PM đổi màn hình → Opus (code) + một dev ĐẠT. Cổng tự nhắc (`nudge-dev-review`, một lần mỗi head); PM trực không mở phiên chấm hình. Prompt cũ dưới đây chỉ để tham khảo.

~~**Review hình ảnh** (Sonnet `high` mặc định; Opus khi Sonnet ghi `pm-needs-opus` hoặc từ vòng thứ 3 — PR đã FAIL trên 2 head khác — PO 09/12; D-035; title `PM review Opus|Sonnet (hình ảnh): PR #<n>`) — PR đụng ảnh trong `public/assets/` hoặc `src/game/scenes|ui|field/`:
```
Review PR #<n> của "Vườn Nhỏ" — CHẤM HÌNH ẢNH so với concept (D-033, D-035). Đọc AGENTS.md, docs/design/UI_STYLE.md, docs/ART.md, Issue và PR; checkout nhánh, npm ci, npm run check (đã gồm build), chạy vite preview, chụp bằng Playwright (deviceScaleFactor 1) các màn hình PR đụng tới ở 390×844 và 1366×768; với asset rời thì ghép asset lên nền/khung tương ứng. Đặt cạnh docs/design/concept/concept-v1.webp (đúng màn), XEM ẢNH và chấm từng hạng mục: bố cục/tỉ lệ, chất liệu và màu, độ bóng/viền/ánh sáng, độ chi tiết, chữ/icon, đồng bộ với asset đã có. Điểm tổng < 90% → FAIL, nêu cụ thể cần sửa gì ở đâu. Tới khi PO báo phát hành v1.0 (PO 09/12, D-035): ngưỡng 80% thay cho 90%, nhưng mọi lỗi tái hiện được vẫn FAIL; phần còn thiếu để đạt 90% ghi "Nên sửa" (PM tách Issue). Kiểm thêm: nền trong suốt, đúng cỡ pixel ASSETS.md, không chữ trong ảnh, không kim cương. Lỗi code tái hiện được cũng FAIL. Đăng MỘT bình luận verdict có điểm từng hạng mục, mô tả bằng lời những gì thấy trên ảnh chụp so với concept (KHÔNG push ảnh hay file nào lên repo); cuối là khối dấu, mỗi dấu một dòng: <!-- pm-verdict: PASS|FAIL sha=<head> --> và <!-- pm-reviewer: opus|sonnet --> (đúng model của bạn). Sonnet: điểm sát ngưỡng (±3%) hoặc khó đánh giá trên ảnh thì thêm dòng <!-- pm-needs-opus --> để Opus chấm lại. Bảo mật: như prompt Review. Không push, không merge. Xong thì dừng.~~
```
**Phiên việc** (Sonnet, tối đa 3 cùng lúc; title `PM #<n>: <tiêu đề>`):
```
Phiên này chỉ làm Issue #<n> — <tiêu đề> của "Vườn Nhỏ". Đọc AGENTS.md, docs/CODING_RULES.md, docs/LESSONS.md, Issue kèm bình luận. Nhánh claude/<n>-<mô-tả>; TDD (skill test-driven-development), npm run check xanh (+ npm run test:e2e nếu đổi code game); PR theo template, Closes #<n>; subscribe PR và sửa theo verdict. Commit/push sau mỗi bước nhỏ. Khi PR merge: bình luận tóm tắt trên Issue rồi dừng. Việc cần PO: Issue needs-po.
```
**Nhận lại PR** (Sonnet; title `PM PR #<n>: nhận lại`):
```
PR #<n> của "Vườn Nhỏ" đã CẦN SỬA 3 lần nên PM nhận lại (D-025). Đọc AGENTS.md, docs/CODING_RULES.md, docs/LESSONS.md, Issue, PR và mọi verdict. Checkout nhánh của PR, sửa đúng các lỗi verdict nêu (TDD), npm run check + npm run test:e2e xanh, push lên chính nhánh đó (không force-push), bình luận tóm tắt. Subscribe PR và sửa theo verdict tới khi merge, rồi dừng.
```
**Gỡ conflict** (Sonnet; title `PM PR #<n>: gỡ conflict`) — PR của PM conflict với `main`, mỗi head một phiên; quá 2 giờ PR vẫn conflict thì PM trực nhắn PM chat gỡ:
```
PR #<n> của "Vườn Nhỏ" (PR của PM) đang conflict với main. Chỉ gỡ conflict, không đổi tính năng. Đọc AGENTS.md, docs/CODING_RULES.md. Checkout nhánh của PR, git fetch origin main && git merge origin/main (không rebase, không force-push). Giải conflict giữ ý định của CẢ HAI bên; npm ci, npm run check + npm run test:e2e xanh rồi commit merge và push lên chính nhánh đó. Nếu không chắc cách giữ cả hai bên (hai bên sửa cùng logic theo hướng khác nhau) hoặc test đỏ mà không rõ vì sao: KHÔNG push, bình luận trên PR các file conflict và lý do, rồi dừng (PM chat xử lý). Ký "— PM (Claude)".
```
**Mốc sprint** (Sonnet `high`; title `Mốc sprint S<N>`; mỗi lần chỉ một phiên, sprint sớm nhất trước — PO 09/12; mỗi sprint nên trùng một mốc PO nghiệm thu):
```
Sprint S<N> của "Vườn Nhỏ" đã kết thúc. Đọc docs/PROCESS.md (mục Review code theo phiên bản), docs/SPRINTS.md, docs/ROADMAP.md. Làm: test tích hợp trên main (npm run check + npm run test:e2e); review toàn bộ code dev đã merge trong sprint → docs/reviews/v0.<N+1>.md (theo dev, mức, bằng chứng), kiểm public/assets/ASSETS.md đủ và đúng nguồn cho mọi asset mới; bài học vào docs/LESSONS.md; Issue sửa; dòng `Mốc: <SHA 40 ký tự của main đã test>` ngay dưới tiêu đề docs/reviews/v0.<N+1>.md (KHÔNG tạo tag git: proxy cloud chặn, PO 10/12); kế hoạch sprint sau (~75% năng lực) trong docs/SPRINTS.md và TẠO SẴN toàn bộ Issue của sprint đó (Độ khó, Bắt đầu, Hạn ISO; giao người hoặc "ai rảnh trước nhận"). Phát hiện bảo mật hoặc việc cần PO: nêu rõ trên Issue needs-po. Xong thì dừng.
```

## Script (`scripts/`)
| Lệnh | Việc |
|---|---|
| `pm-tick.mjs` | **Lệnh duy nhất của PM trực** (mục Nhịp mỗi giờ) |
| `pm-opened.mjs` | PM trực chạy sau khi mở/archive phiên hoặc nhắn verdict / nhắn phiên kẹt thành công (`review`, `conflict`, `sprint`, `archived`, `relayed`, `woke`): đăng dấu để không mở trùng và để biết phiên nào cần archive |
| `pm-registry.mjs` | Sổ #47: `show`, `add-session` (`--issue` là số Issue, hoặc số PR với phiên nhận lại PR), `update-session`, `archive`, `set-fixed --role pm-truc\|pm-chat\|khoi-tao`, `archived-fixed`, `po-notified`, `apply-scan` (chỉ ghi mốc báo PO) |
| `pm-gate.mjs` | Cổng merge: không tham số = xem hành động; `--test N`, `--merge N`, `--notify N` |
| `pm-scan.mjs`, `pm-deadlines.mjs` (+ `nudge.sh`), `pm-daily.mjs` | Thư viện của pm-tick, chạy riêng được (`pm-deadlines --dry-run`, `pm-daily --today`) |

PR là **mã không đáng tin**: `pm-gate --test` chạy cô lập (user `pmtest` không đặc quyền, bản clone riêng, `node_modules` chỉ cài từ lockfile của `origin/main` bằng `--ignore-scripts`, mạng và PID namespace riêng); thiếu điều kiện cô lập thì **từ chối chạy** (`scripts/lib/gate-test.mjs`). Script lỗi thoát mã ≠ 0 kèm `{"ok":false,"error":...}`. Sửa script thì sửa test trước (TDD). **Không chạy `npm test` trên máy đang chạy `pm-gate --test`**: test sandbox thật dọn mọi tiến trình của `pmtest` và giết lượt test PR đang chạy (03/12).

Dấu trên #47 (chỉ tin của `Shine201194`; script chỉ đọc bình luận 7 ngày gần nhất): `pm-daily date=…` (đã tổng kết), `pm-session-open review|sprint …` (đã mở phiên), `pm-archived session=…` (đã archive). Trên PR: `pm-review-dispatch sha=…` (đã mở review cho head đó, 90 phút không mở lại). Phiên review/mốc sprint mở quá 7 ngày mà chưa có `pm-archived` sẽ rơi khỏi danh sách archive: PM chat dọn tay.

## Khởi động PM chat
Đọc `docs/PM.md` (bỏ qua mục "Prompt các phiên PM trực mở" tới khi cần), `docs/PROCESS.md` và phần chỉ mục đầu `docs/DECISIONS.md` của repo game, sprint đang chạy trong `docs/SPRINTS.md`, cộng phần "Tình hình" của prompt bàn giao. Tài liệu khác (spec, `AGENTS.md`, mục D-xxx chi tiết) chỉ đọc khi việc cần (PO 04/12: phiên mới nhẹ hơn).

## Sự cố và thay phiên
- **Thay phiên tự động qua phiên Khởi tạo** (PO 10/12): PM chat và PM trực vượt **65%** ngữ cảnh (`context_usage.used_tokens / max_tokens`) thì được thay, PO không phải làm gì. Phiên mới luôn do phiên **Khởi tạo** (phiên gốc, mục Prompt Khởi tạo) tạo, không do phiên cũ tạo: phiên cũ tạo phiên mới thì phiên mới là phiên con của nó, mỗi lần thay chuỗi dài thêm 1 tầng, tới tầng 8 thì không mở được phiên review/việc nữa (sự cố 10/12).
  - **Ai phát hiện**: PM chat tự kiểm ở bước đầu mỗi lần PO nhắn (`get_session` không truyền ID); PM trực tự kiểm mỗi nhịp và kiểm hộ PM chat mỗi giờ (nhắn PM chat tự thay, vì lời bàn giao phải do phiên cũ viết). Còn nén tự động (PO đặt `/autocompact`): vừa nén thì đọc lại #47 và các mục "Sự cố", "Luật tạm" của file này để chắc không rơi quy tắc.
  - **PM chat thay**: viết lời bàn giao đầy đủ (tình hình, việc đang theo dõi, luật PO đang hiệu lực, lượt đầu làm gì), rồi `send_message` vào phiên Khởi tạo (`fixed.khoiTao.session`) nội dung "THAY PM CHAT" + xuống dòng + lời bàn giao (≤ 64 KiB). Khởi tạo tạo phiên Opus ở môi trường Default, ghi sổ (phiên cũ tự vào "Chờ archive") và nhắn lại ID mới; PM chat cũ báo PO 1 dòng rồi thôi nhận việc. Lời bàn giao phải dặn lượt đầu của phiên mới: với mỗi phiên trong `fixed.pendingArchive` không còn RUNNING thì `archive_session` rồi `archived-fixed --session <ID>` (bị chặn thì để PM trực làm qua pm-tick).
  - **PM trực thay**: PM trực `send_message` vào Khởi tạo "THAY PM TRỰC <ID>"; Khởi tạo xóa lịch cũ, tạo phiên theo mục Prompt PM trực, ghi sổ, đặt lịch phút 15. PM trực mới archive phiên cũ qua `archive[]` của pm-tick khi phiên cũ không còn chạy.
  - **Chưa có Khởi tạo** (sổ không có dòng `Khởi tạo`) hoặc Khởi tạo bị chặn: báo PO "Cần anh: …", không tự tạo phiên kế nhiệm (tránh dài chuỗi). PO tạo phiên Khởi tạo theo mục Prompt Khởi tạo.
  - Phiên ngắn (review, phiên việc, mốc sprint, gỡ conflict) không thay phiên: xong việc thì archive.
  - **Không archive tổ tiên**: phiên con không được archive phiên cha/tổ tiên. Vì vậy phiên Khởi tạo cũ không vào "Chờ archive" (nó là tổ tiên của PM chat/PM trực); phiên Khởi tạo mới (phiên gốc) tự archive nó ở lượt đầu. **Chuyển giao lần đầu** sang Khởi tạo (10/12, PM chat cũ là tổ tiên của PM trực cũ): thay **PM trực trước** (PM trực mới là con của Khởi tạo, archive được PM trực cũ), rồi mới thay PM chat (PM trực mới không phải hậu duệ của PM chat cũ, nên archive được).
  - Ghi sổ luôn qua `set-fixed` (phiên Khởi tạo chạy cho PM chat/PM trực; phiên Khởi tạo tự ghi cho chính nó ở lượt đầu, vì PO tạo nó). `set-fixed` đưa phiên cũ của mọi vai vào dòng "Chờ archive"; pm-tick đưa dòng đó vào `archive[]` (`type: fixed`), PM trực archive khi phiên cũ không còn chạy rồi chạy `confirm`. Archive bị chặn: PM trực in "Lỗi hệ thống: không archive được phiên <ID>: <lỗi>", nhịp sau thử lại.
  - Lịch hẹn PM trực: **xóa lịch cũ TRƯỚC khi tạo phiên mới** (lỗi hoặc bị chặn thì dừng thay phiên, báo PO), tạo lịch mới sau khi ghi sổ. Lý do (04/12): lịch gắn phiên đã archive vẫn chạy, mỗi giờ mở một phiên rỗng tốn hạn mức.
- **Hỏi PM / Trả lời PM (PO 18/12):** dev và Claude Duet hỏi PM bằng bình luận trên Issue/PR **bắt đầu bằng** `Hỏi PM:`. Nhịp :15, pm-tick đưa câu chưa có trả lời vào `pm_chat_lines` (lúc mới có, nhắc lại sau 2 giờ); sau 4 giờ thêm dòng "Cần anh quyết: câu hỏi trên #N … chưa được PM trả lời sau 4 giờ" cho PO. PM chat trả lời bằng bình luận **bắt đầu bằng** `Trả lời PM:` trên cùng Issue/PR (thiếu tiền tố này thì pm-tick coi như chưa trả lời).
- **Claude Duet (PO 18/12):** giao việc cho Duet bằng Issue có nhãn `duet` (bỏ `pm-viec` để PM trực không mở phiên trùng). Duet tự quét `is:open label:duet` mỗi giờ, bình luận "Bắt đầu", ký "— Duet (Claude)" (dùng chung tài khoản Shine201194 với PM), mở PR có nhãn `duet`; PR đi cổng pm-test + Opus như PR của PM, PM trực merge. Lỗi test/verdict FAIL nằm trên PR, Duet tự đọc. Không nhắn qua phiên.
- PR của PM conflict với `main`: pm-tick đưa phiên **Gỡ conflict** (Sonnet) vào `sessions_to_open`, mỗi head một lần; phiên xong (PR đổi head hoặc đóng) thì vào `archive`. Sau 2 giờ PR vẫn conflict: pm-tick đưa dòng vào `pm_chat_lines`, PM trực `send_message` vào phiên PM chat (mỗi giờ), PM chat tự gỡ, không cần PO.
- PR cổng không tự xử lý (quá nhiều file nên danh sách file không đầy đủ, đổi dependency, dev sửa `.github/`): mỗi giờ (nhịp :15) pm-tick đưa dòng "PR #N cần PM chat xử lý tay" vào `pm_chat_lines` tới khi PR rời trạng thái đó (sự cố #374, 21/12). PM chat kiểm đủ điều kiện của cổng bằng tay; merge tay cần PO đồng ý.
- **Hết hạn mức giữa lượt** (PO 09/12): PM trực tự hồi phục nhờ lịch hẹn; phiên review được mở lại sau 90 phút. Phiên việc, mốc sprint, gỡ conflict thì nằm im: mỗi giờ pm-tick đưa chúng vào `wake_check`, PM trực nhắn "làm tiếp" vào phiên có lượt cuối lỗi (tối đa 2 lần, dấu `pm-woke` trên #47), quá thì báo PO.
- GitHub sập: chờ; PM trực xử lý tồn đọng khi hồi phục.
- Test flaky ≥ 2 lần cùng test: tạo Issue.
- Script lỗi: PM trực in "Lỗi hệ thống: <error>"; PM chat sửa trong `pm-skill`. Không sửa #47 bằng tay.
- **PO có thể vắng** (PO 04/12): mỗi giờ (nhịp :15) `pm-tick` chuyển các dòng "Lỗi hệ thống" / "Cần anh quyết" của nhịp đó vào `pm_chat_lines` (tiền tố "PM trực chuyển: "), script lỗi thì PM trực tự chuyển. PM chat nhận thì kiểm bằng dữ liệu thật (`gh api`, `list_events`, chạy lại), tự chọn cách sửa tối ưu, sửa xong báo PO, không chờ duyệt. Riêng phát hiện bảo mật và PR của PM CẦN SỬA lần 3: giữ nguyên chờ PO `/review`.

## Mô hình
Script (0 token): `pm-tick`. Sonnet: PM trực, phiên việc, phiên mốc sprint, review PR dev phần UI/test/asset. Opus: PM chat, review PR dev phần khó/quan trọng và mọi PR của PM trên happy-farm, và PR `pm-skill` trừ PR nhỏ (Sonnet, xem mục Luật merge).
