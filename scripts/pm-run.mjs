#!/usr/bin/env node
// Trọn một nhịp của PM trực trong MỘT lệnh (chạy ở thư mục happy-farm, không tham số):
//   node ../pm-skill/scripts/pm-run.mjs
// kéo main mới của pm-skill và repo game → chạy pm-tick bằng tiến trình con (đúng bản vừa kéo về) → đọc sổ #47 → in một dòng JSON gọn:
//   {ok, report?, pm_chat_lines?, session_messages?, sessions_to_open?, archive?, wake_check?, merged?, tested?, pm_chat_session?, check_context?, log}
// Trường rỗng thì bỏ (thiếu = không có việc); bản đầy đủ của pm-tick và dòng tiến độ nằm trong file `log`. Mọi `confirm` chạy được ngay
// từ happy-farm. Lỗi: {"ok":false,"error",...}, mã thoát 1; git không cập nhật được thì KHÔNG chạy pm-tick (cổng merge không chạy bằng code cũ).
// Bị dừng (SIGTERM/SIGINT, như khi Bash hết 55 phút): dừng lệnh đang chạy, không chạy lệnh nào nữa; pm-tick chưa xong thì ok:false.
// Giới hạn đã biết: SIGKILL không bắt được, nên pm-tick đang chạy sẽ chạy tiếp một mình tới hết (docs/PM.md, mục Script).
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
/** Một lần pull bình thường mất vài giây; treo thì bỏ và thử lại, để không ăn hết 55 phút của nhịp. */
export const GIT_TIMEOUT_MS = 120_000;
/** git cần vài giây để tự dọn file khóa sau SIGTERM; quá ngần này thì SIGKILL. */
const KILL_GRACE_MS = 10_000;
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

/**
 * `exec(cmd, args, {timeoutMs?})` → {code, stdout, stderr}, không bao giờ ném. `saveLog(text)` → đường dẫn file log.
 * `stop`: AbortSignal, bật khi nhịp bị dừng (lý do là tên tín hiệu); từ lúc đó không chạy thêm lệnh nào.
 */
export async function runPm({
  now = new Date(), exec, pmRoot = PM_ROOT, gameDir = GAME_DIR, saveLog, stop = new AbortController().signal,
  sleep = (ms) => delay(ms, undefined, { signal: stop }).catch(() => {}),
}) {
  const stopped = () => `nhịp bị dừng (${stop.reason})`;
  const run = (...command) => (stop.aborted ? { code: stop.reason, stdout: '', stderr: stopped() } : exec(...command));
  const node = (script, ...args) => run(process.execPath, [`${pmRoot}scripts/${script}`, ...args]);
  const git = async (repo, attempts, ...args) => {
    let r;
    for (let i = 1; i <= attempts; i++) {
      r = await run('git', ['-C', repo, ...args], { timeoutMs: GIT_TIMEOUT_MS });
      if (r.code === 0) return null;
      // Git chết vì nhịp bị dừng không phải lỗi mạng: thử lại là chạy tiếp cổng merge sau khi đã bị dừng.
      if (!stop.aborted && i < attempts) await sleep(2000 * i);
      if (stop.aborted) return `${stopped()} khi git ${args[0]} ở ${repo}`;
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
  let log;
  let logError = null;
  // pm-tick đã merge, đã đăng bình luận: đĩa đầy hay TMPDIR hỏng không được làm mất kết quả đó.
  try { log = saveLog(raw ? `${raw.stderr}\n${raw.stdout}` : `${gitError}\n`); } catch (e) { logError = `không ghi được log: ${e.message}`; }

  if (!tick.ok) {
    const error = logError ? `${tick.error} (${logError})` : tick.error;
    return { ok: false, error, ...(fixed ? { pm_chat_session: fixed.pmChat.session } : {}), log };
  }

  const out = { ok: true };
  for (const [key, value] of Object.entries(tick)) {
    if (!LOG_ONLY.has(key) && !isEmpty(value)) out[key] = Array.isArray(value) ? value.map(fromGameDir) : value;
  }
  const errors = [fixed ? null : `đọc sổ #47: ${registry.error}`, logError].filter(Boolean).map((e) => `Lỗi hệ thống: ${e}`);
  if (errors.length) out.report = [out.report, ...errors].filter(Boolean).join('\n');
  if (fixed) {
    if (out.pm_chat_lines) out.pm_chat_session = fixed.pmChat.session;
    out.check_context = contextChecks(fixed, now);
  }
  return { ...out, log };
}

/**
 * Chạy lệnh con và gom đầu ra. `stop` bật thì chuyển đúng tín hiệu đó cho lệnh con, như khi chạy nó trực tiếp.
 * Lệnh có `timeoutMs` (git) chạy trong nhóm tiến trình riêng và bị dừng cả nhóm: git-remote-https còn sống sẽ giữ ống đầu ra, lệnh không bao giờ xong.
 */
export function makeExec({ stop, killGraceMs = KILL_GRACE_MS } = {}) {
  return (cmd, args, { timeoutMs } = {}) => new Promise((resolve) => {
    const group = timeoutMs !== undefined;
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: group });
    const out = { stdout: '', stderr: '' };
    for (const k of ['stdout', 'stderr']) child[k].setEncoding('utf8').on('data', (d) => { out[k] += d; });
    const timers = [];
    let timedOut = false;
    const kill = (signal) => {
      try { if (group) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* đã thoát */ }
    };
    const end = (signal) => {
      kill(signal);
      if (group) timers.push(setTimeout(() => kill('SIGKILL'), killGraceMs));
    };
    const onStop = () => end(stop.reason);
    stop?.addEventListener('abort', onStop, { once: true });
    if (group) timers.push(setTimeout(() => { timedOut = true; end('SIGTERM'); }, timeoutMs));
    const finish = (code) => {
      timers.forEach(clearTimeout);
      stop?.removeEventListener('abort', onStop);
      if (timedOut) out.stderr = `${out.stderr.trimEnd()}\n${cmd} quá ${String(timeoutMs / 1000).replace('.', ',')} giây, đã dừng`;
      resolve({ code, ...out });
    };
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
    const stopper = new AbortController();
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => stopper.abort(signal));
    const r = await runPm({ now, exec: makeExec({ stop: stopper.signal }), saveLog, stop: stopper.signal });
    if (!r.ok) process.exitCode = 1;
    return r;
  });
}
