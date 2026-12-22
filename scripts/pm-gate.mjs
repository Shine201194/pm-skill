#!/usr/bin/env node
// Cổng merge chạy trong phiên PM trực (D-029, D-031).
//   node scripts/pm-gate.mjs            → JSON {ok, main, actions[], waiting[]} (chỉ đọc)
//   node scripts/pm-gate.mjs --test N   → test (origin/main + PR) rồi đăng một bình luận kèm dấu pm-test
//   node scripts/pm-gate.mjs --batch N,M → test GỘP 2–4 PR đã đủ duyệt một lượt; xanh thì merge cả nhóm (PO 22/12)
//   node scripts/pm-gate.mjs --merge N  → kiểm lại điều kiện, squash merge, đóng Issue, bình luận
//   node scripts/pm-gate.mjs --notify N → nhắc tác giả PR dev (conflict, hoặc sửa `.github/`), một lần cho mỗi head
// Lỗi → stderr "pm-gate: LỖI: ...", stdout {"ok":false,"error":...}, mã thoát 1.
import { cliMain, isMain } from './lib/cli.mjs';
import { GAME_DIR } from './lib/paths.mjs';
import { createClient, PmError } from './lib/gh.mjs';
import { runGate, runMerge, runNotify } from './lib/gate-run.mjs';
import { runCombined, runTest } from './lib/gate-test.mjs';
import { batchNumbers, runBatch } from './lib/gate-batch.mjs';


function numArg(flag) {
  const i = process.argv.indexOf(flag);
  const n = Number(process.argv[i + 1]);
  if (!Number.isInteger(n) || n <= 0) throw new PmError(`${flag} cần số PR hợp lệ`);
  return n;
}

if (isMain(import.meta.url)) {
  await cliMain('pm-gate', async () => {
    const client = createClient();
    if (process.argv.includes('--test')) return runTest({ client, number: numArg('--test'), repoDir: GAME_DIR });
    if (process.argv.includes('--batch')) return runBatch({ client, numbers: batchNumbers(process.argv[process.argv.indexOf('--batch') + 1]), repoDir: GAME_DIR });
    if (process.argv.includes('--merge')) return runMerge({ client, number: numArg('--merge'), check: (n) => runCombined({ client, numbers: [n], checkOnly: true, repoDir: GAME_DIR }) });
    if (process.argv.includes('--notify')) return runNotify({ client, number: numArg('--notify') });
    return runGate({ client });
  });
}
