#!/usr/bin/env node
// Một nhịp 1 giờ (phút 15) của PM trực (D-031, D-032); PM trực gọi qua pm-run.mjs:
//   node scripts/pm-tick.mjs
// quét → test (≤ 4 PR) → merge → nhắc hạn (mỗi giờ) → tổng kết (khi qua 00:00, một lần/ngày) → JSON
//   {ok, report, po_lines, pm_chat_lines[], session_messages[], sessions_to_open[], archive[], merged[], tested[]}
// PM trực chỉ: in nguyên văn `report` (rỗng thì không in); mở từng phiên trong `sessions_to_open` đúng model/prompt
// trong docs/PM.md rồi chạy `confirm` của mục đó; với mỗi `session_messages`: send_message rồi `confirm`; với mỗi mục `archive`: get_session, xong thì archive_session rồi `confirm`.
// Lỗi: stderr "pm-tick: LỖI: ...", stdout {"ok":false,"error":...}, mã thoát 1 → PM trực in "Lỗi hệ thống: <error>".
import { cliMain, isMain, rejectUnknownArgs } from './lib/cli.mjs';
import { GAME_DIR } from './lib/paths.mjs';
import { createClient } from './lib/gh.mjs';
import { runTick } from './lib/tick.mjs';
import { realDeps } from './lib/tick-deps.mjs';
import { runDaily } from './pm-daily.mjs';
import { runDeadlines } from './pm-deadlines.mjs';
import { runRegistry } from './pm-registry.mjs';
import { runScan } from './pm-scan.mjs';


if (isMain(import.meta.url)) {
  await cliMain('pm-tick', async () => {
    rejectUnknownArgs('pm-tick', process.argv.slice(2), []);
    const client = createClient();
    const now = new Date();
    return runTick({ now, deps: realDeps({ client, now, repoDir: GAME_DIR, mods: { runScan, runRegistry, runDeadlines, runDaily } }) });
  });
}
