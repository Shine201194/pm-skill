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
Một lệnh trong `pm-skill`: `node scripts/pm-tick.mjs` = quét → merge PR sẵn sàng → test (≤ 2 PR, ưu tiên PR đã review ĐẠT; test xong PR nào merge ngay PR đó) → mỗi giờ (nhịp :15) nhắc hạn và nhắc dev hết việc → tổng kết ngày (nhịp đầu tiên sau 00:00, một lần) → JSON:
- `report`: in nguyên văn cho PO (rỗng thì không in). Gồm "Cần anh quyết: …" (needs-po, PR của PM CẦN SỬA 3 lần, bảo mật), "Cần anh: #N … quá hạn …" (trễ > 1 giờ), "Cần anh: hết việc trong sprint", "Lỗi hệ thống: …", tổng kết ngày.
- `sessions_to_open[]`: `{type, model, effort?, title, prompt, confirm, pr|issue|sprint, head?}`. Mở bằng `create_session` (model, effort, title đúng như mục; prompt theo bảng dưới, thay `<n>`, `<tiêu đề>`, `<N>`), **mở được rồi mới chạy `confirm`** (thay `<SESSION_ID>` bằng ID vừa tạo). Mở lỗi: không chạy `confirm`, in "Lỗi hệ thống: không mở được phiên <title>: <lỗi>"; nhịp sau tự đưa lại.
- `session_messages[]`: `{session, pr, message, confirm}` — PR do phiên PM (sổ #47) đang làm có verdict FAIL trên head hiện tại: PM trực `send_message` vào phiên đó rồi chạy `confirm` (dấu `pm-fail-relayed` trên PR, mỗi head một lần). Lý do (PO 04/12): đăng ký theo dõi PR không đánh thức phiên khi verdict là bình luận do chính tài khoản PM đăng (#110, #131, #139 nằm chờ 40–60 phút).
- `archive[]`: với mỗi mục, `get_session`; còn chạy thì bỏ qua (nhịp sau tự đưa lại); đã xong thì `archive_session`, rồi chạy `confirm` (phiên việc: xóa dòng sổ #47; review/mốc sprint: đăng dấu `pm-archived`; phiên PM chat cũ `type: fixed`: `archived-fixed` xóa khỏi dòng "Chờ archive").

| `prompt` | Repo (`source_url`) | Nội dung |
|---|---|---|
| `review` | happy-farm | Prompt **Review** |
| `review-visual` | happy-farm | Prompt **Review hình ảnh** (D-035) |
| `work` | happy-farm | Prompt **Phiên việc** (Issue #`issue`) |
| `takeover` | happy-farm | Prompt **Nhận lại PR** (PR #`pr`) |
| `conflict` | happy-farm | Prompt **Gỡ conflict** (PR #`pr` của PM) |
| `sprint` | happy-farm | Prompt **Mốc sprint** |

### Prompt PM trực
Thay PM trực (PM chat hoặc PM trực cũ làm): **trước tiên** xóa lịch hẹn "Kiểm tra" của phiên cũ (`delete_trigger`; lỗi hoặc bị chặn thì dừng thay phiên, báo PO). Rồi tạo phiên PM trực bằng `create_session`: `source_url` `https://github.com/Shine201194/happy-farm`, `environment_id` của môi trường **"PM Trực"** (tra bằng `list_environments`; setup script của môi trường này phải có dòng clone pm-skill), model `sonnet`, title `PM trực — Vườn Nhỏ`, prompt dưới. Rồi ghi sổ (`set-fixed --role pm-truc`), đặt 1 lịch mới phút 15 vào phiên mới (PO 10/12: PM trực 1 lần/giờ; không đặt lịch phút 45) (`create_trigger` với `persistent_session_id`). PM chat thay thì PM chat tự archive phiên cũ ngay sau đó; PM trực cũ tự thay thì phiên mới archive nó khi nó không còn chạy. `create_session` lỗi sau khi đã xóa lịch: tạo lại lịch phút 15 cho phiên cũ, không archive, báo PO. Không cần PO tạo tay.
```
Bạn là PM TRỰC của "Vườn Nhỏ". PO đọc phiên này. Ký "— PM (Claude)". Đọc docs/PM.md của repo pm-skill (thư mục pm-skill cạnh happy-farm; thiếu thì: git clone -q --depth 1 https://github.com/Shine201194/pm-skill ../pm-skill).
Mỗi tin "Kiểm tra": cd vào thư mục pm-skill, chạy: for d in . "${PM_GAME_DIR:-../happy-farm}"; do git -C "$d" checkout -q main && git -C "$d" pull -q --ff-only; done; rồi node scripts/pm-tick.mjs. In nguyên văn `report` (rỗng: không in gì).
Với mỗi mục sessions_to_open: create_session đúng model/effort/title, prompt theo bảng trong docs/PM.md; thành công thì chạy lệnh `confirm` (thay <SESSION_ID>), lỗi thì in "Lỗi hệ thống: không mở được phiên <title>: <lỗi>".
Với mỗi mục archive: get_session; còn chạy thì bỏ qua; xong thì archive_session rồi chạy `confirm`; archive_session lỗi hoặc bị chặn thì in "Lỗi hệ thống: không archive được phiên <session>: <lỗi>" (nhịp sau tự thử lại).
Với mỗi dòng pm_chat_lines: send_message vào phiên PM chat (`fixed.pmChat.session` trong node scripts/pm-registry.mjs show), nội dung đúng dòng đó; không in cho PO.
Với mỗi mục session_messages: send_message vào phiên `session`, nội dung đúng `message`; gửi được thì chạy `confirm`, lỗi thì in "Lỗi hệ thống: không nhắn được phiên <session> (PR #<pr>): <lỗi>" (nhịp sau tự thử lại).
Với mỗi mục wake_check (chỉ có ở nhịp :15): get_session(session); chỉ khi status_bucket là failed (lượt cuối lỗi, thường do hết hạn mức) thì: exhausted=false → send_message `message` vào phiên rồi chạy `confirm`; exhausted=true → in "Cần anh: phiên <label> (<session>) kẹt, đã nhắn 2 lần". Phiên khác trạng thái: bỏ qua.
Script lỗi (mã ≠ 0): in "Lỗi hệ thống: <error>"; nếu là nhịp :15 thì send_message đúng dòng đó (thêm "PM trực chuyển: " ở đầu) vào phiên PM chat; rồi dừng. Không quyết sản phẩm, không code, không push, không thêm dependency. Không chạy npm test trong phiên này.
Mỗi tin "Kiểm tra", sau pm-tick: get_session (không truyền ID) → external_metadata.context_usage; vượt 50% thì tự thay phiên theo mục "Sự cố và thay phiên", ĐÚNG THỨ TỰ: (1) delete_trigger lịch "Kiểm tra" đang gắn phiên này (lỗi hoặc bị chặn: in "Lỗi hệ thống: không xóa được lịch cũ, chưa thay phiên" và dừng); (2) tạo phiên PM trực mới với prompt này (lỗi: tạo lại lịch phút 15 cho phiên này, in "Lỗi hệ thống: thay phiên thất bại" và dừng); (3) set-fixed --role pm-truc; (4) tạo 1 lịch mới (cron 15 * * * *, prompt "Kiểm tra") gắn phiên mới; không tạo lịch phút 45.
Mỗi tin "Kiểm tra": get_session (không truyền ID) → parent_session_id; nếu phiên cha có title "PM trực — Vườn Nhỏ", chưa ARCHIVED và session_status không phải RUNNING (phiên cũ đã làm xong lượt thay phiên) thì archive_session nó (bị chặn: in "Lỗi hệ thống: không archive được phiên <ID>: <lỗi>").
Mỗi giờ (nhịp :15), sau bước trên: lấy ID PM chat (`fixed.pmChat.session` trong node scripts/pm-registry.mjs show); get_session(ID đó) → context_usage; vượt **60%** và phiên chưa archive (đang chạy hay đang nghỉ đều tính) thì send_message vào phiên đó: "Ngữ cảnh đã vượt 60% (tự nén không chạy): thay phiên ngay theo docs/PM.md mục Sự cố và thay phiên", và in 1 dòng "PM chat <x>% ngữ cảnh: đã nhắc thay phiên". Chỉ nhắc 1 lần cho mỗi ID.
```

### Prompt các phiên PM trực mở (đều trên repo happy-farm)
Chung: ký "— PM (Claude)"; không push `main`, không thêm dependency, không quyết sản phẩm; commit/PR không ghi tên model.

**Review** (title `PM review Opus|Sonnet: PR #<n>`):
```
Review PR #<n> của "Vườn Nhỏ". Đọc AGENTS.md, docs/CODING_RULES.md, docs/LESSONS.md, Issue và PR; checkout nhánh, chạy npm run check. CHỈ chặn merge (FAIL) khi có lỗi TÁI HIỆN ĐƯỢC trong phạm vi Issue (nêu cách tái hiện); góp ý khác ghi "Nên sửa", không chặn. Phát hiện bảo mật: nêu rõ, FAIL, và thêm dòng <!-- pm-security sha=<head> --> vào khối dấu. Đăng MỘT bình luận verdict, cuối bình luận là khối dấu, mỗi dấu một dòng riêng: <!-- pm-verdict: PASS|FAIL sha=<head> --> và <!-- pm-reviewer: opus|sonnet --> (đúng model của bạn); Sonnet thấy cần Opus thì thêm <!-- pm-needs-opus -->. Không gửi PR review APPROVED/CHANGES_REQUESTED, không push, không merge. Xong thì dừng.
```
**Review hình ảnh** (Sonnet `high` mặc định; Opus khi Sonnet ghi `pm-needs-opus` hoặc từ vòng thứ 3 — PR đã FAIL trên 2 head khác — PO 09/12; D-035; title `PM review Opus|Sonnet (hình ảnh): PR #<n>`) — PR đụng ảnh trong `public/assets/` hoặc `src/game/scenes|ui|field/`:
```
Review PR #<n> của "Vườn Nhỏ" — CHẤM HÌNH ẢNH so với concept (D-033, D-035). Đọc AGENTS.md, docs/design/UI_STYLE.md, docs/ART.md, Issue và PR; checkout nhánh, npm ci, npm run check (đã gồm build), chạy vite preview, chụp bằng Playwright (deviceScaleFactor 1) các màn hình PR đụng tới ở 390×844 và 1366×768; với asset rời thì ghép asset lên nền/khung tương ứng. Đặt cạnh docs/design/concept/concept-v1.webp (đúng màn), XEM ẢNH và chấm từng hạng mục: bố cục/tỉ lệ, chất liệu và màu, độ bóng/viền/ánh sáng, độ chi tiết, chữ/icon, đồng bộ với asset đã có. Điểm tổng < 90% → FAIL, nêu cụ thể cần sửa gì ở đâu. Tới khi PO báo phát hành v1.0 (PO 09/12, D-035): ngưỡng 80% thay cho 90%, nhưng mọi lỗi tái hiện được vẫn FAIL; phần còn thiếu để đạt 90% ghi "Nên sửa" (PM tách Issue). Kiểm thêm: nền trong suốt, đúng cỡ pixel ASSETS.md, không chữ trong ảnh, không kim cương. Lỗi code tái hiện được cũng FAIL. Đăng MỘT bình luận verdict có điểm từng hạng mục, mô tả bằng lời những gì thấy trên ảnh chụp so với concept (KHÔNG push ảnh hay file nào lên repo); cuối là khối dấu, mỗi dấu một dòng: <!-- pm-verdict: PASS|FAIL sha=<head> --> và <!-- pm-reviewer: opus|sonnet --> (đúng model của bạn). Sonnet: điểm sát ngưỡng (±3%) hoặc khó đánh giá trên ảnh thì thêm dòng <!-- pm-needs-opus --> để Opus chấm lại. Bảo mật: như prompt Review. Không push, không merge. Xong thì dừng.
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
| `pm-registry.mjs` | Sổ #47: `show`, `add-session` (`--issue` là số Issue, hoặc số PR với phiên nhận lại PR), `update-session`, `archive`, `set-fixed --role pm-truc\|pm-chat`, `archived-fixed`, `po-notified`, `apply-scan` (chỉ ghi mốc báo PO) |
| `pm-gate.mjs` | Cổng merge: không tham số = xem hành động; `--test N`, `--merge N`, `--notify N` |
| `pm-scan.mjs`, `pm-deadlines.mjs` (+ `nudge.sh`), `pm-daily.mjs` | Thư viện của pm-tick, chạy riêng được (`pm-deadlines --dry-run`, `pm-daily --today`) |

PR là **mã không đáng tin**: `pm-gate --test` chạy cô lập (user `pmtest` không đặc quyền, bản clone riêng, `node_modules` chỉ cài từ lockfile của `origin/main` bằng `--ignore-scripts`, mạng và PID namespace riêng); thiếu điều kiện cô lập thì **từ chối chạy** (`scripts/lib/gate-test.mjs`). Script lỗi thoát mã ≠ 0 kèm `{"ok":false,"error":...}`. Sửa script thì sửa test trước (TDD). **Không chạy `npm test` trên máy đang chạy `pm-gate --test`**: test sandbox thật dọn mọi tiến trình của `pmtest` và giết lượt test PR đang chạy (03/12).

Dấu trên #47 (chỉ tin của `Shine201194`; script chỉ đọc bình luận 7 ngày gần nhất): `pm-daily date=…` (đã tổng kết), `pm-session-open review|sprint …` (đã mở phiên), `pm-archived session=…` (đã archive). Trên PR: `pm-review-dispatch sha=…` (đã mở review cho head đó, 90 phút không mở lại). Phiên review/mốc sprint mở quá 7 ngày mà chưa có `pm-archived` sẽ rơi khỏi danh sách archive: PM chat dọn tay.

## Khởi động PM chat
Đọc `docs/PM.md` (bỏ qua mục "Prompt các phiên PM trực mở" tới khi cần), `docs/PROCESS.md` và phần chỉ mục đầu `docs/DECISIONS.md` của repo game, sprint đang chạy trong `docs/SPRINTS.md`, cộng phần "Tình hình" của prompt bàn giao. Tài liệu khác (spec, `AGENTS.md`, mục D-xxx chi tiết) chỉ đọc khi việc cần (PO 04/12: phiên mới nhẹ hơn).

## Sự cố và thay phiên
- **PM chat: nén trước, thay phiên sau** (PO 04/12). Môi trường Default có biến `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50` (PO tự đặt trong Settings), nên phiên tự nén khi ngữ cảnh chạm 50%. Mỗi lần PO nhắn, PM chat kiểm `context_usage` và đếm số lần đã nén: `grep -c '"compact_boundary"'` trên file transcript `.jsonl` mới nhất trong `~/.claude/projects/*/`.
  - Dưới 50%: làm bình thường.
  - Vừa nén (lần 1 hoặc 2): đọc lại #47 và các mục "Sự cố", "Luật tạm" của file này để chắc không rơi quy tắc.
  - **Thay phiên** khi một trong ba điều kiện: đã nén **2 lần** (sai lệch cộng dồn), hoặc nén xong vẫn **> 40%** (nền quá nặng), hoặc **> 60%** (tự nén không chạy; PM trực cũng nhắc ở mốc này). Viết bàn giao **trước** lần nén tiếp theo, khi ngữ cảnh còn đầy đủ. Không nén thêm trước hay sau khi thay.
  - Phiên PM chat mới: kiểm biến có nạp không: `get_session` → `external_metadata.autocompact_state.threshold` phải ≈ 50% `effective_window` (phiên 04/12 trước khi PO đặt: `784000`/`980000` = 80%, `source: model-default`; `echo $CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` ra `80`), báo PO 1 dòng; không nạp thì đề xuất PO phương án ghi `autoCompactWindow` vào `~/.claude/settings.json` qua setup script (chờ PO duyệt).
  - Phiên ngắn (PM trực ở môi trường "PM Trực", review, phiên việc) giữ quy tắc riêng bên dưới.
- **Thay phiên cố định** (hỏng, hoặc quá ngưỡng ngữ cảnh: **PM chat theo mục trên**, PM trực 50% (PO 04/12: phần hệ thống tự nạp đã ~30% ngay khi khởi động, ngưỡng 30% bắt thay phiên liên tục) — phiên tự kiểm `get_session` → `context_usage`; PO chốt 03/12: luôn archive phiên cũ để tránh trùng). Tự động, không cần PO tạo tay hay duyệt (đã chạy thật 03/12: PM trực mới có sẵn pm-skill từ setup script):
  1. Tạo phiên mới bằng `create_session` với **`source_url` happy-farm** (pm-skill có sẵn nhờ setup script, không `add_repo`). **PM chat**: truyền `environment_id` của môi trường **Default** (tra `list_environments`; bỏ trống thì kế thừa môi trường của phiên gọi), model `opus`, prompt bàn giao đầy đủ (tình hình, việc đang theo dõi, luật). **PM trực**: như mục Prompt PM trực (môi trường "PM Trực"). Ai phát hiện: **PM chat** tự kiểm ở bước đầu tiên mỗi lần PO nhắn (`get_session` không truyền ID); **PM trực** tự kiểm mỗi nhịp và kiểm hộ PM chat mỗi giờ (nhắn PM chat tự thay, vì lời bàn giao phải do phiên cũ viết).
  2. Ghi sổ: luôn do **phiên gọi** (phiên cũ) chạy ngay sau `create_session`: `set-fixed --role pm-chat|pm-truc --session <ID vừa tạo>`. Phiên mới KHÔNG tự ghi sổ cho mình (chế độ auto chặn vì coi là phiên AI tự đổi người được giám sát, 04/12).
  3. Lịch hẹn: **xóa lịch cũ TRƯỚC bước 1** (lỗi hoặc bị chặn thì dừng thay phiên, báo PO); sau bước 2 tạo lịch mới gắn ID mới. Lý do (04/12): phiên PM trực mới archive phiên cũ khi nó chưa kịp xóa lịch cũ; lịch gắn phiên đã archive vẫn chạy, mỗi giờ mở một phiên rỗng tốn hạn mức.
  4. Archive phiên cũ. **PM chat**: phiên PM chat MỚI tự archive ở lượt đầu tiên, không chờ PO nhắc (PO 09/12; đã chạy được thật 09/12): `get_session` (không truyền ID) → `parent_session_id`; `get_session` phiên cha: title PM chat, chưa ARCHIVED và không RUNNING thì `archive_session` rồi `node scripts/pm-registry.mjs archived-fixed --session <ID>`; còn RUNNING thì thử lại ở lượt PO nhắn kế tiếp. Dự phòng: `set-fixed --role pm-chat` tự đưa ID cũ vào dòng `- Chờ archive:` của #47; `pm-tick` đưa nó vào `archive[]` (`type: fixed`) và PM trực archive khi phiên cũ không còn chạy, rồi chạy `confirm` (`archived-fixed --session <ID>`). PM chat mới bị chặn archive thì để PM trực làm, không hỏi PO. PM trực archive bị chặn thì in "Lỗi hệ thống: không archive được phiên <ID>: <lỗi>" và nhịp sau thử lại. **PM trực**: PM chat thay thì PM chat archive phiên cũ; PM trực cũ tự thay thì phiên mới archive nó chỉ khi nó không còn RUNNING (phiên cũ có thể đang làm dở); bị chặn thì in "Lỗi hệ thống", PO archive tay.
- PR của PM conflict với `main`: pm-tick đưa phiên **Gỡ conflict** (Sonnet) vào `sessions_to_open`, mỗi head một lần; phiên xong (PR đổi head hoặc đóng) thì vào `archive`. Sau 2 giờ PR vẫn conflict: pm-tick đưa dòng vào `pm_chat_lines`, PM trực `send_message` vào phiên PM chat (mỗi giờ), PM chat tự gỡ, không cần PO.
- **Hết hạn mức giữa lượt** (PO 09/12): PM trực tự hồi phục nhờ lịch hẹn; phiên review được mở lại sau 90 phút. Phiên việc, mốc sprint, gỡ conflict thì nằm im: mỗi giờ pm-tick đưa chúng vào `wake_check`, PM trực nhắn "làm tiếp" vào phiên có lượt cuối lỗi (tối đa 2 lần, dấu `pm-woke` trên #47), quá thì báo PO.
- GitHub sập: chờ; PM trực xử lý tồn đọng khi hồi phục.
- Test flaky ≥ 2 lần cùng test: tạo Issue.
- Script lỗi: PM trực in "Lỗi hệ thống: <error>"; PM chat sửa trong `pm-skill`. Không sửa #47 bằng tay.
- **PO có thể vắng** (PO 04/12): mỗi giờ (nhịp :15) `pm-tick` chuyển các dòng "Lỗi hệ thống" / "Cần anh quyết" của nhịp đó vào `pm_chat_lines` (tiền tố "PM trực chuyển: "), script lỗi thì PM trực tự chuyển. PM chat nhận thì kiểm bằng dữ liệu thật (`gh api`, `list_events`, chạy lại), tự chọn cách sửa tối ưu, sửa xong báo PO, không chờ duyệt. Riêng phát hiện bảo mật và PR của PM CẦN SỬA lần 3: giữ nguyên chờ PO `/review`.

## Mô hình
Script (0 token): `pm-tick`. Sonnet: PM trực, phiên việc, phiên mốc sprint, review PR dev phần UI/test/asset. Opus: PM chat, review PR dev phần khó/quan trọng và mọi PR của PM trên happy-farm, và PR `pm-skill` trừ PR nhỏ (Sonnet, xem mục Luật merge).
