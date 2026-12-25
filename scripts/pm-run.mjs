#!/usr/bin/env node
// Trọn một nhịp của PM trực trong MỘT lệnh (chạy ở thư mục happy-farm, không tham số):
//   node ../pm-skill/scripts/pm-run.mjs
// kéo main mới của pm-skill và repo game → chạy pm-tick bằng tiến trình con (đúng bản vừa kéo về) → đọc sổ #47 → in một dòng JSON gọn:
//   {ok, report?, pm_chat_lines?, session_messages?, sessions_to_open?, archive?, wake_check?, merged?, tested?, pm_chat_session?, check_context?, log}
// Trường rỗng thì bỏ (thiếu = không có việc); bản đầy đủ của pm-tick và dòng tiến độ nằm trong file `log`. Mọi `confirm` chạy được ngay
// từ happy-farm. Lỗi: {"ok":false,"error",...}, mã thoát 1; git không cập nhật được thì KHÔNG chạy pm-tick (cổng merge không chạy bằng code cũ).
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliMain, isMain, rejectUnknownArgs } from './lib/cli.mjs';
import { GAME_DIR, PM_ROOT } from './lib/paths.mjs';
import { vnHour } from './lib/time.mjs';

/**
 * PM trực vượt ngần này token thì thay phiên. Đo 25/12: phiên mới đã ~115 nghìn (đọc PM.md), mỗi nhịp thêm 12–15 nghìn, mỗi bước đọc lại
 * tất cả; một lần thay tốn khoảng 0,9 USD. 250 nghìn là chỗ tổng chi phí thấp nhất: 150 nghìn thì cứ ~3 nhịp phải thay, 650 nghìn thì đọc lại quá nhiều.
 */
export const PM_TRUC_MAX_TOKENS = 250_000;
const OTHERS_MAX_PERCENT = 65;
/** PM trực và Khởi tạo lớn chậm: kiểm 4 giờ một lần (mỗi lần get_session tốn ~2 nghìn token nằm lại trong ngữ cảnh). */
const SLOW_CHECK_HOURS = 4;
const PULL_ATTEMPTS = 3;
/** Trường của pm-tick mà PM trực không dùng (po_lines trùng report). Trường lạ vẫn được in, không nuốt. */
const LOG_ONLY = new Set(['ok', 'steps', 'po_lines']);

const lastLine = (s) => String(s ?? '').trim().split('\n').at(-1);
const isEmpty = (v) => v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length);

/** Kết quả một script con in JSON ở dòng cuối; mã thoát ≠ 0 luôn là lỗi. */
function readJson(name, { code, stdout, stderr }) {
  let out;
  try { out = JSON.parse(lastLine(stdout)); } catch { out = { ok: false }; }
  if (code === 0 && out.ok) return out;
  return { ok: false, error: out.error ?? `${name} dừng với mã ${code}: ${lastLine(stderr) || lastLine(stdout) || 'không in gì'}` };
}

const fromGameDir = (item) => (item?.confirm ? { ...item, confirm: item.confirm.replace(/^node scripts\//, 'node ../pm-skill/scripts/') } : item);

function contextChecks(fixed, now) {
  const checks = [{ role: 'PM chat', session: fixed.pmChat.session, replace_over_percent: OTHERS_MAX_PERCENT }];
  if (vnHour(now) % SLOW_CHECK_HOURS === 0) {
    checks.push(
      { role: 'PM trực', session: fixed.pmTruc.session, replace_over_tokens: PM_TRUC_MAX_TOKENS },
      { role: 'Khởi tạo', session: fixed.khoiTao?.session ?? null, replace_over_percent: OTHERS_MAX_PERCENT },
    );
  }
  return checks;
}

/** `exec(cmd, args)` → {code, stdout, stderr}, không bao giờ ném. `saveLog(text)` → đường dẫn file log. */
export async function runPm({ now = new Date(), exec, pmRoot = PM_ROOT, gameDir = GAME_DIR, saveLog, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const node = (script, ...args) => exec(process.execPath, [`${pmRoot}scripts/${script}`, ...args]);
  const git = async (repo, attempts, ...args) => {
    let r;
    for (let i = 1; i <= attempts; i++) {
      r = await exec('git', ['-C', repo, ...args]);
      if (r.code === 0) return null;
      if (i < attempts) await sleep(2000 * i);
    }
    return `git ${args[0]} ở ${repo}: ${lastLine(r.stderr) || `mã ${r.code}`}`;
  };
  const update = async () => {
    for (const repo of [pmRoot, gameDir]) {
      const error = await git(repo, 1, 'checkout', '-q', 'main') ?? await git(repo, PULL_ATTEMPTS, 'pull', '-q', '--ff-only');
      if (error) return error;
    }
    return null;
  };

  const gitError = await update();
  const raw = gitError ? null : await node('pm-tick.mjs');
  const tick = gitError ? { ok: false, error: gitError } : readJson('pm-tick', raw);
  const registry = readJson('pm-registry', await node('pm-registry.mjs', 'show'));
  const fixed = registry.registry?.fixed;
  const log = saveLog(raw ? `${raw.stderr}\n${raw.stdout}` : `${gitError}\n`);

  if (!tick.ok) return { ok: false, error: tick.error, ...(fixed ? { pm_chat_session: fixed.pmChat.session } : {}), log };

  const out = { ok: true };
  for (const [key, value] of Object.entries(tick)) {
    if (!LOG_ONLY.has(key) && !isEmpty(value)) out[key] = Array.isArray(value) ? value.map(fromGameDir) : value;
  }
  if (!fixed) out.report = [out.report, `Lỗi hệ thống: đọc sổ #47: ${registry.error}`].filter(Boolean).join('\n');
  else {
    if (out.pm_chat_lines) out.pm_chat_session = fixed.pmChat.session;
    out.check_context = contextChecks(fixed, now);
  }
  return { ...out, log };
}

/** Chạy lệnh con và gom đầu ra. Nhịp bị dừng (hết 55 phút) thì chuyển tín hiệu cho pm-tick, như khi chạy pm-tick trực tiếp. */
function spawnExec(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { stdout: '', stderr: '' };
    for (const k of ['stdout', 'stderr']) child[k].setEncoding('utf8').on('data', (d) => { out[k] += d; });
    const forward = (signal) => child.kill(signal);
    process.on('SIGTERM', forward).on('SIGINT', forward);
    const finish = (code) => { process.off('SIGTERM', forward).off('SIGINT', forward); resolve({ code, ...out }); };
    child.on('error', (e) => { out.stderr += e.message; finish(1); });
    child.on('close', (code, signal) => finish(code ?? signal));
  });
}

if (isMain(import.meta.url)) {
  await cliMain('pm-run', async () => {
    rejectUnknownArgs('pm-run', process.argv.slice(2), []);
    const now = new Date();
    const saveLog = (text) => {
      const path = join(tmpdir(), `pm-run-${now.toISOString().replace(/\D/g, '').slice(0, 14)}-${process.pid}.log`);
      writeFileSync(path, text);
      return path;
    };
    const r = await runPm({ now, exec: spawnExec, saveLog });
    if (!r.ok) process.exitCode = 1;
    return r;
  });
}
