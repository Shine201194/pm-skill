// Chạy test cổng merge cho một PR trong phiên PM trực (Issue #78): `origin/main` + `git merge` head của PR trong
// worktree tạm → npm ci → npm run check → Playwright. Đăng MỘT bình luận kèm dấu `pm-test`, rồi dọn worktree.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pkgScriptsOnly } from './gate.mjs';
import { PmError, REPO } from './gh.mjs';


const R = `repos/${REPO}`;
const MAX_LISTED = 4;

/** Chuyển báo cáo JSON của Playwright thành số liệu + tên test lỗi (duyệt cả suite lồng). */
export function parsePlaywrightJson(json) {
  const s = json?.stats;
  if (!s || typeof s.expected !== 'number' || typeof s.unexpected !== 'number') throw new PmError('Báo cáo Playwright thiếu `stats`: không kết luận được');
  const failures = [];
  const walk = (suite) => {
    for (const sp of suite.specs ?? []) {
      if (sp.ok === false) failures.push(`${sp.file ?? suite.title} › ${sp.title} [${sp.tests?.[0]?.projectName ?? '?'}]`);
    }
    for (const sub of suite.suites ?? []) walk(sub);
  };
  for (const suite of json.suites ?? []) walk(suite);
  return { passed: s.expected, failed: s.unexpected, flaky: s.flaky ?? 0, skipped: s.skipped ?? 0, failures };
}

const fmtTime = (sec) => `${Math.floor(sec / 60)} phút ${Math.round(sec % 60)} giây`;

// Mọi chuỗi do mã PR tạo ra (tên test, `file`, `projectName`, đuôi log) là KHÔNG tin cậy và được đăng dưới tên tài khoản PM.
// Không chép nguyên văn: thoát & < > (để không tạo được `<!-- pm-verdict ... -->` hay entity), đổi backtick (không đóng khối code),
// bỏ ký tự điều khiển, cắt độ dài. Chúng chỉ nằm trong khối ```text do script tự mở/đóng (Opus review #79 lần 5).
export function sanitizeUntrusted(text, max = 200) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]/g, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/`/g, 'ˋ')
    .slice(0, max);
}

/** Tên test đỏ (dòng FAIL) trong đuôi log của `npm run check`; không có thì 5 dòng cuối. Đã làm sạch, để trong khối ```text. */
export function failedTests(tail, max = 4) {
  const lines = String(tail ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const fails = [...new Set(lines.filter((l) => /^FAIL\b/.test(l)))];
  return (fails.length ? fails.slice(0, max) : lines.slice(-5)).map((l) => sanitizeUntrusted(l));
}

/** Bình luận gọn (≤ 15 dòng). Dấu cuối là thứ `decideGate` đọc; chữ ký đi sau dấu. */
export function formatTestComment({ head, main, conflict = false, check, e2e, seconds }) {
  const lines = [];
  let pass = false;
  if (conflict) {
    lines.push(`**Test cổng merge: LỖI** — \`${head.slice(0, 7)}\` không gộp được với \`main\` \`${main.slice(0, 7)}\` (conflict). Tác giả cập nhật nhánh theo \`main\`.`);
  } else if (check && !check.ok) {
    lines.push(`**Test cổng merge: LỖI** — \`${head.slice(0, 7)}\` gộp với \`main\` \`${main.slice(0, 7)}\``);
    lines.push('- `npm run check`: ❌ (không chạy Playwright)');
    lines.push('```text', ...String(check.tail ?? '').trim().split('\n').slice(-5).map((l) => sanitizeUntrusted(l)), '```');
  } else {
    pass = e2e.failed === 0;
    lines.push(`**Test cổng merge: ${pass ? 'ĐẠT' : 'LỖI'}** — \`${head.slice(0, 7)}\` gộp với \`main\` \`${main.slice(0, 7)}\``);
    lines.push('- `npm run check`: ✅');
    lines.push(`- Playwright: ${Number(e2e.passed) || 0} pass, ${Number(e2e.failed) || 0} fail, ${Number(e2e.flaky) || 0} flaky, ${Number(e2e.skipped) || 0} skip (retries 1)`);
    if (e2e.failures.length) {
      lines.push('```text', ...e2e.failures.slice(0, MAX_LISTED).map((f) => sanitizeUntrusted(f)));
      if (e2e.failures.length > MAX_LISTED) lines.push(`... và ${e2e.failures.length - MAX_LISTED} test lỗi khác`);
      lines.push('```');
    }
  }
  lines.push(`Thời gian: ${fmtTime(seconds)}.`);
  lines.push('', `<!-- pm-test: ${pass ? 'PASS' : 'FAIL'} sha=${head} base=${main} -->`, '— PM (Claude)');
  return lines.join('\n');
}

// Biến môi trường được phép truyền cho lệnh chạy code của PR (npm ci có postinstall, npm run check chạy tests/ và
// package.json của PR, Playwright chạy playwright.config.ts của PR). Token bị loại: code của dev không được đăng dấu
// dưới tên PM hay merge/push (Opus review #79, mục 2).
// CHROMIUM_WEBGL_RENDERER(_FIRST), SWIFTSHADER_THREADS: máy cloud đặt sẵn để Chromium vẽ WebGL bằng bản SwiftShader nhanh; thiếu thì e2e quá giờ (22/12).
const ENV_ALLOW = /^(CHROMIUM_WEBGL_RENDERER(_FIRST)?|SWIFTSHADER_THREADS|PATH|HOME|USER|LANG|LC_\w+|TMPDIR|TERM|TZ|CI|NODE_\w+|npm_config_\w+|PLAYWRIGHT_\w+|(HTTPS?|ALL|NO)_PROXY|SSL_CERT_(FILE|DIR)|CURL_CA_BUNDLE|REQUESTS_CA_BUNDLE|GIT_SSL_CAINFO)$/i;
const ENV_DENY = /TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|USERCONFIG|GLOBALCONFIG|^GH_|^GITHUB_|_KEY$/i;
export function safeEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => ENV_ALLOW.test(k) && !ENV_DENY.test(k)));
}

// PO chốt 03/12: code PR là KHÔNG đáng tin. Proxy của phiên cloud tự gắn quyền `Shine201194` cho mọi tiến trình và
// phiên PM trực chạy bằng root, nên lọc env không đủ. Code PR (git merge, npm run check, Playwright) chạy bằng
//   - một user Linux riêng không đặc quyền (`pmtest`): không ghi được repoDir hay $HOME thật;
//   - trong mạng riêng không có đường ra (`unshare -n`, chỉ bật loopback cho web server của Playwright);
//   - trong BẢN CLONE RIÊNG (git init + fetch từ repoDir, thư mục tạm thuộc pmtest), HOME tạm, cấu hình git toàn cục tắt.
// Bước duy nhất cần mạng là `npm ci --ignore-scripts --userconfig /dev/null` (không chạy mã PR), cũng bằng pmtest.
// Sau test chỉ đọc file kết quả và `rm -rf`; không chạy git ngoài sandbox trên thư mục đó.
export const SANDBOX_USER = 'pmtest';
const PY_LOOPBACK = [
  'import fcntl,os,socket,struct,sys',
  's=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)',
  "fcntl.ioctl(s.fileno(),0x8914,struct.pack('16sH14s',b'lo',0x41,b'\\0'*14))",
  'os.execvp(sys.argv[1],sys.argv[1:])',
].join('\n');
const PRIV = [`--reuid=${SANDBOX_USER}`, `--regid=${SANDBOX_USER}`, '--clear-groups', '--no-new-privs', '--'];
/** → {cmd, args}: chạy `cmd args...` bằng user pmtest (còn mạng). */
export function asUserCmd(cmd, args) {
  return { cmd: 'setpriv', args: [...PRIV, cmd, ...args] };
}
/** → {cmd, args}: như asUserCmd nhưng trong mạng riêng chỉ có loopback (unshare chạy trước khi bỏ quyền root). */
export function sandboxCmd(cmd, args) {
  const u = asUserCmd(cmd, args);
  // -p -f --kill-child --mount-proc: PID namespace riêng; khi lệnh kết thúc, kernel giết MỌI tiến trình trong đó
  // (kể cả `setsid cmd &`), nên không có tiến trình nền nào sống sang lượt --test sau (Opus review #79 lần 4).
  return { cmd: 'unshare', args: ['-n', '-p', '-f', '--kill-child', '--mount-proc', 'python3', '-c', PY_LOOPBACK, u.cmd, ...u.args] };
}
/** Ngược lại với asUserCmd/sandboxCmd: lệnh thật + kiểu bọc ('sandbox' | 'user' | null). Dùng trong test. */
export function unwrapCmd(cmd, args) {
  const cut = (a) => { const i = a.indexOf('--'); return { cmd: a[i + 1], args: a.slice(i + 2) }; };
  if (cmd === 'unshare' && args[0] === '-n') return { ...cut(args), wrap: 'sandbox' };
  if (cmd === 'setpriv') return { ...cut(args), wrap: 'user' };
  return { cmd, args, wrap: null };
}

/** Tạo user pmtest nếu chưa có. Ném PmError nếu không làm được (thiếu root, thiếu useradd). */
export async function ensureSandboxUser(run = sh) {
  if ((await run('id', ['-u', SANDBOX_USER])).code === 0) return;
  const r = await run('useradd', ['--system', '--no-create-home', '--shell', '/usr/sbin/nologin', SANDBOX_USER]);
  if (r.code !== 0 || (await run('id', ['-u', SANDBOX_USER])).code !== 0) throw new PmError(`Không tạo được user ${SANDBOX_USER} (cần root, useradd): từ chối --test. ${r.tail.trim().split('\n').slice(-1)[0] ?? ''}`.trim());
}

// node_modules CHỈ cài từ lockfile của origin/main, bằng root (mã tin cậy), `--ignore-scripts`, một lần cho mỗi lockfile (cache theo
// hash). Mã PR KHÔNG BAO GIỜ chạy `npm ci`: bản clone PR chỉ nhận một BẢN SAO node_modules (PO chốt 03/12, Opus review #79 lần 4).
const DEPS_FILES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc'];

/** Đọc nội dung các file dependency trong `dir`: Buffer, null (không có) hoặc 'không phải file thường' (symlink, thư mục...). */
export function readDepsFiles(dir) {
  return Object.fromEntries(DEPS_FILES.map((f) => {
    const p = join(dir, f);
    let st;
    try { st = lstatSync(p); } catch { return [f, null]; }
    return [f, st.isFile() ? readFileSync(p) : 'không phải file thường'];
  }));
}
/** Tên các file dependency khác nhau giữa hai bộ (so NỘI DUNG, không phải git diff). */
export function diffDeps(a, b) {
  return DEPS_FILES.filter((f) => {
    const x = a[f];
    const y = b[f];
    if (x === null || y === null || typeof x === 'string' || typeof y === 'string') return x !== y;
    return !x.equals(y);
  });
}
/** 19/12: như diffDeps nhưng bỏ qua package.json khi chỉ khác "scripts" (node_modules vẫn cài từ lockfile của main). */
export function blockingDeps(a, b) {
  return diffDeps(a, b).filter((f) => !(f === 'package.json' && Buffer.isBuffer(a[f]) && Buffer.isBuffer(b[f])
    && pkgScriptsOnly(a[f].toString('utf8'), b[f].toString('utf8'))));
}
const assertSafeDir = (p, what) => {
  const st = lstatSync(p);
  if (!st.isDirectory() || st.isSymbolicLink() || (st.mode & 0o022) !== 0 || (process.getuid && st.uid !== process.getuid())) {
    throw new PmError(`Thư mục ${what} (${p}) không an toàn: phải là thư mục thật, thuộc người chạy script và không ghi được bởi người khác`);
  }
};
/** → đường dẫn node_modules trong cache (cài nếu chưa có). `mainFiles` = nội dung file dependency của origin/main. */
export async function ensureDepsCache({ cacheRoot, mainFiles, run, timeoutMs = 240_000, log = () => {} }) {
  mkdirSync(cacheRoot, { recursive: true, mode: 0o755 });
  assertSafeDir(cacheRoot, 'cache node_modules');
  const h = createHash('sha256');
  for (const f of DEPS_FILES) { const c = mainFiles[f]; h.update(`${f}:${Buffer.isBuffer(c) ? c.length : 'none'}:`); if (Buffer.isBuffer(c)) h.update(c); }
  const entry = join(cacheRoot, h.digest('hex').slice(0, 20));
  if (existsSync(join(entry, '.complete'))) { assertSafeDir(entry, 'cache node_modules'); return join(entry, 'node_modules'); }
  const tmp = `${entry}.tmp-${process.pid}-${Date.now()}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { mode: 0o755 });
  try {
    for (const f of DEPS_FILES) if (Buffer.isBuffer(mainFiles[f])) writeFileSync(join(tmp, f), mainFiles[f]);
    log('cài node_modules từ lockfile của main (root, --ignore-scripts)');
    const r = await run('npm', ['ci', '--no-audit', '--no-fund', '--ignore-scripts', '--userconfig', '/dev/null'], { cwd: tmp, cleanEnv: true, timeoutMs });
    if (r.code !== 0) throw new PmError(`npm ci lỗi (cache từ lockfile của main): ${r.tail.trim().split('\n').slice(-3).join(' | ')}`);
    writeFileSync(join(tmp, '.complete'), 'ok');
    rmSync(entry, { recursive: true, force: true });
    renameSync(tmp, entry);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return join(entry, 'node_modules');
}

/** Giết mọi tiến trình của user pmtest rồi kiểm lại; còn sống thì ném lỗi (fail closed). Lệnh chạy ngoài PID namespace (npm ci) cần bước này. */
export async function purgeSandboxUser(run = sh) {
  for (let i = 0; i < 3; i++) {
    await run('pkill', ['-KILL', '-u', SANDBOX_USER]); // mã 1 = không có tiến trình nào: bình thường
    // Tiến trình zombie (đã bị giết, chưa ai thu dọn) vô hại: chỉ tính tiến trình có trạng thái khác Z.
    const ps = await run('ps', ['-u', SANDBOX_USER, '-o', 'stat=']);
    if (!ps.tail.split('\n').some((l) => l.trim() && !l.trim().startsWith('Z'))) return;
  }
  throw new PmError(`Còn tiến trình của user ${SANDBOX_USER} mà không giết được: từ chối --test (không dựng thư mục khi tiến trình cũ còn có thể ghi vào đó)`);
}

/** Chạy lệnh, gom đuôi output, giới hạn thời gian; hết giờ thì giết CẢ NHÓM tiến trình (web server của Playwright). Trả {code, tail}. */
export function sh(cmd, args, { cwd, env, timeoutMs = 300_000, cleanEnv = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...(cleanEnv ? safeEnv(process.env) : process.env), ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* nhóm đã hết */ } };
    let tail = '';
    const keep = (d) => { tail = (tail + d).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => { tail += `\n[hết ${Math.round(timeoutMs / 1000)} giây, đã dừng]`; killGroup(); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: 127, tail: `${tail}\n${e.message}` }); });
    child.on('close', (code) => { clearTimeout(timer); killGroup(); resolve({ code: code ?? 1, tail }); });
  });
}

// Cấu hình git của bản clone phiên có thể bị sửa: lệnh git của script (chạy bằng root) bỏ qua hai khóa nguy hiểm.
const GIT_SAFE = { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null' };
const CA_VARS = ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE'];

/** Test PR #number trên (origin/main + PR). `repoDir` = bản clone đang chạy script. */
// Ngân sách mặc định 1800 giây (17/12: bộ e2e 431 test mất 16–20 phút). pm-tick truyền ngân sách
// theo phần còn lại của nhịp (tick.mjs: TICK_TEST_BUDGET_MS) để cả nhịp (1 giờ, phút 15) dưới 55 phút.
export async function runTest({ client, number, ...opts }) {
  const t = await runCombined({ client, numbers: [number], ...opts });
  const head = t.heads[0].head;
  // Head đổi trong lúc test: kết quả không còn đúng cho PR này, không đăng.
  const after = await client.get(`${R}/pulls/${number}`);
  if (after?.head?.sha !== head) return { ok: true, posted: false, stale: true, pr: number, reason: 'head đổi trong lúc test' };
  const body = formatTestComment({ head, main: t.base, ...t.result, seconds: t.seconds });
  await client.post(`${R}/issues/${number}/comments`, body);
  const pass = body.includes('pm-test: PASS');
  return { ok: true, posted: true, pr: number, result: pass ? 'PASS' : 'FAIL', head, base: t.base, seconds: Math.round(t.seconds), comment: body };
}

/**
 * Gộp lần lượt `numbers` lên origin/main trong sandbox rồi chạy check + Playwright MỘT lần. Không đăng gì.
 * → {base, heads: [{pr, head}], trees: [cây sau từng PR] (chỉ khi ≥ 2 PR), result: {conflict?, conflictPr?, check, e2e}, seconds}
 */
export async function runCombined({ run = sh, lockFile = run === sh ? join(tmpdir(), 'pm-gate.lock') : null, ...opts }) {
  // Lượt test bắt đầu bằng việc giết mọi tiến trình pmtest, nên hai lượt cùng máy sẽ phá nhau.
  const release = lockFile ? await takeLock(lockFile) : () => {};
  try { return await combined({ run, ...opts }); } finally { await release(); }
}

/**
 * Khóa do kernel giữ (flock) qua một tiến trình con sống nhờ stdin của ta: ta chết kiểu gì thì khóa cũng tự nhả, không có
 * khóa cũ phải dọn (dọn khóa cũ bằng tay từng để hai lượt cùng vào, review #48). Bận → PmError code LOCK_BUSY.
 */
export function takeLock(file) {
  return new Promise((resolve, reject) => {
    const child = spawn('flock', ['--nonblock', '--conflict-exit-code', '75', file, 'sh', '-c', 'echo ok; exec cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const closed = new Promise((r) => { child.once('close', r); });
    child.once('error', (e) => reject(new PmError(`Không giữ được khóa test của máy này (flock): ${e.message}`)));
    child.once('exit', (code) => reject(code === 75
      ? Object.assign(new PmError('Đang có lượt test khác trên máy này: chờ xong rồi chạy lại'), { code: 'LOCK_BUSY' })
      : new PmError(`Không giữ được khóa test của máy này (flock mã ${code})`)));
    child.stdout.once('data', () => resolve(async () => { child.stdin.end(); await closed; }));
  });
}

async function combined({ client, numbers, checkOnly = false, repoDir, cacheRoot = join(tmpdir(), 'pm-gate-deps'), run, budgetMs = 1_800_000, log = (m) => process.stderr.write(`pm-gate: ${m}\n`), env: parentEnv = process.env }) {
  const label = numbers.map((n) => `#${n}`).join('+');
  const ref = (n) => `refs/pm-gate/pr-${n}`;
  const started = Date.now();
  const heads = [];
  for (const n of numbers) {
    const detail = await client.get(`${R}/pulls/${n}`);
    if (detail?.state !== 'open') throw new PmError(`PR #${n} không còn mở`);
    heads.push({ pr: n, head: detail.head.sha });
  }
  // Lệnh của script trên repoDir (tin cậy, chạy bằng root).
  const git = (args, o = {}) => run('git', args, { cwd: repoDir, env: GIT_SAFE, ...o });
  const must = async (r, what) => { if (r.code !== 0) throw new PmError(`${what} lỗi: ${r.tail.trim().split('\n').slice(-3).join(' | ')}`); return r; };

  await must(await git(['fetch', '--quiet', 'origin', 'main', ...numbers.map((n) => `+refs/pull/${n}/head:${ref(n)}`)]), 'git fetch');
  const mainSha = (await must(await git(['rev-parse', 'origin/main']), 'git rev-parse')).tail.trim();
  for (const { pr, head } of heads) {
    const fetched = (await must(await git(['rev-parse', ref(pr)]), 'git rev-parse')).tail.trim();
    if (fetched !== head) throw new PmError(`Head của PR #${pr} vừa đổi (${head.slice(0, 7)} → ${fetched.slice(0, 7)}), chạy lại nhịp sau`);
  }

  // Clone nông (--depth) có thể thiếu merge-base với PR cũ: lấy đủ lịch sử trước khi gộp, kẻo báo nhầm là conflict.
  const shallow = (await git(['rev-parse', '--is-shallow-repository'])).tail.trim() === 'true';
  for (const { head } of shallow ? heads : []) {
    if ((await git(['merge-base', mainSha, head])).code === 0) continue;
    log(`${label}: clone nông thiếu merge-base, git fetch --unshallow`);
    await must(await git(['fetch', '--quiet', '--unshallow', 'origin']), 'git fetch --unshallow');
    break; // đã đủ lịch sử cho mọi PR
  }

  // Không cô lập được thì không chạy code PR (fail closed): user riêng, không ghi được repoDir và $HOME thật, mạng riêng.
  await ensureSandboxUser(run);
  const realHome = parentEnv.HOME ?? '/root';
  const w0 = sandboxCmd('sh', ['-c', 'test ! -w "$0" && test ! -w "$1"', repoDir, realHome]);
  const probe = await run(w0.cmd, w0.args, { cleanEnv: true });
  if (probe.code !== 0) throw new PmError(`Không cô lập được code PR (cần root, unshare -n, setpriv, python3; user ${SANDBOX_USER} không được ghi ${repoDir} và ${realHome}): từ chối --test. ${probe.tail.trim().split('\n').slice(-1)[0] ?? ''}`.trim());

  await purgeSandboxUser(run); // tiến trình pmtest sót từ lượt trước sẽ ghi được vào thư mục sắp chown cho pmtest

  const dir = mkdtempSync(join(tmpdir(), `pm-gate-${numbers.join('-')}-`));
  const home = join(dir, 'home');
  const tmp = join(dir, 'tmp');
  const src = join(dir, 'src');
  const out = join(dir, 'pw-report.json');
  let result;
  const trees = [];
  try {
    for (const d of [home, tmp, src]) mkdirSync(d);
    // CA của proxy nằm trong $HOME (700) nên user riêng không đọc được: chép sang thư mục tạm.
    const sandboxEnv = { HOME: home, TMPDIR: tmp, CI: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
    for (const v of CA_VARS) {
      const f = parentEnv[v];
      if (f && existsSync(f)) { const dst = join(dir, `ca-${v}.pem`); copyFileSync(f, dst); sandboxEnv[v] = dst; }
    }
    if (!parentEnv.PLAYWRIGHT_BROWSERS_PATH && existsSync('/opt/pw-browsers')) sandboxEnv.PLAYWRIGHT_BROWSERS_PATH = '/opt/pw-browsers';
    // Bản clone riêng: không dùng chung .git, cấu hình hay hooks với repoDir. Dựng bằng root (tin cậy) rồi giao cho pmtest.
    await must(await run('git', ['init', '-q', src], { env: GIT_SAFE }), 'git init');
    await must(await run('git', ['-C', src, 'fetch', '--quiet', '--no-tags', repoDir, 'refs/remotes/origin/main:refs/pm/main', ...numbers.map((n) => `${ref(n)}:refs/pm/pr-${n}`)], { env: GIT_SAFE }), 'git fetch vào bản clone riêng');
    await must(await run('git', ['-C', src, 'checkout', '--quiet', '--detach', mainSha], { env: GIT_SAFE }), 'git checkout');
    // node_modules: chỉ từ lockfile của main (cây vừa checkout là main, mã PR chưa chạy gì), cài bằng root, rồi chép sang clone PR.
    const mainDeps = readDepsFiles(src);
    const nm = await ensureDepsCache({ cacheRoot, mainFiles: mainDeps, run, timeoutMs: Math.min(240_000, Math.max(30_000, budgetMs - (Date.now() - started))), log: (m) => log(`${label}: ${m}`) });
    await must(await run('cp', ['-a', nm, join(src, 'node_modules')]), 'cp node_modules');
    chmodSync(dir, 0o755);
    await must(await run('chown', ['-R', `${SANDBOX_USER}:${SANDBOX_USER}`, dir]), 'chown');
    const inSandbox = (cmd, args, o = {}) => { const x = sandboxCmd(cmd, args); return run(x.cmd, x.args, { cwd: src, cleanEnv: true, ...o, env: { ...sandboxEnv, ...o.env } }); };
    const left = () => Math.max(30_000, budgetMs - (Date.now() - started));

    let conflictPr = null;
    const batch = numbers.length > 1;
    const gitAs = (args) => inSandbox('git', ['-c', 'user.name=pm-gate', '-c', 'user.email=pm-gate@localhost', ...args]);
    for (const { pr, head } of heads) {
      // Gộp nhiều PR phải squash như GitHub sẽ làm: merge commit che mất conflict của PR xếp chồng (review pm-skill #47).
      const merge = await gitAs(batch ? ['merge', '--squash', head] : ['merge', '--no-edit', head]);
      if (merge.code !== 0) {
        // Chỉ báo "conflict" khi git nói đúng vậy; lỗi khác (sandbox, quyền, git hỏng) phải lộ ra, không biến thành dấu FAIL giả.
        if (!/CONFLICT|Automatic merge failed/.test(merge.tail)) throw new PmError(`git merge lỗi (không phải conflict): ${merge.tail.trim().split('\n').slice(-3).join(' | ')}`);
        conflictPr = pr;
        break;
      }
      // Mã PR chưa chạy dòng nào nên cây đọc ở đây đáng tin: gate-batch so với main sau từng lần merge thật.
      if (batch) {
        await must(await gitAs(['commit', '--quiet', '--no-verify', '--allow-empty', '-m', `squash #${pr}`]), 'git commit bản gộp');
        const tree = (await must(await inSandbox('git', ['rev-parse', 'HEAD^{tree}']), 'git rev-parse cây gộp')).tail.trim();
        if (!/^[0-9a-f]{40}$/.test(tree)) throw new PmError(`Không đọc được cây gộp sau PR #${pr}: ${sanitizeUntrusted(tree)}`);
        trees.push(tree);
      }
    }
    if (conflictPr !== null) {
      result = { conflict: true, conflictPr, check: null, e2e: null };
    } else {
      // Cây PR (sau merge) phải có file dependency Y HỆT main: so NỘI DUNG file trên đĩa (không chỉ git diff). Mọi tiến trình
      // của sandbox đã chết (PID namespace) nên không còn gì ghi chen được trước bước check/Playwright.
      const changedDeps = blockingDeps(mainDeps, readDepsFiles(src));
      if (changedDeps.length) throw new PmError(`PR đổi dependency (${changedDeps.join(', ')}): không tự test, PM kiểm tay`);
      log(`${label}: npm run check`);
      const check = await inSandbox('npm', ['run', 'check'], { timeoutMs: Math.min(240_000, left()) });
      if (check.code !== 0) result = { check: { ok: false, tail: check.tail }, e2e: null };
      else if (checkOnly) result = { check: { ok: true }, e2e: null };
      else {
        log(`${label}: playwright`);
        const pw = await inSandbox('npx', ['playwright', 'test', '--workers', String(Math.min(8, Math.max(3, availableParallelism()))), '--reporter=json', '--trace', 'off'], { env: { PLAYWRIGHT_JSON_OUTPUT_NAME: out }, timeoutMs: left() });
        // File kết quả do code PR có thể ghi: chỉ đọc nếu là file thường (không theo symlink), rồi parse JSON.
        if (!existsSync(out) || !lstatSync(out).isFile()) throw new PmError(`Playwright không tạo báo cáo (mã ${pw.code}): ${pw.tail.trim().split('\n').slice(-3).join(' | ')}`);
        result = { check: { ok: true }, e2e: parsePlaywrightJson(JSON.parse(readFileSync(out, 'utf8'))) };
      }
    }
  } finally {
    await purgeSandboxUser(run).catch((e) => log(`${label}: purge sau lượt test lỗi (lượt sau sẽ từ chối nếu còn tiến trình): ${e.message}`)); // không tiến trình nào của mã PR được sống sau lượt này
    rmSync(dir, { recursive: true, force: true }); // không chạy git ngoài sandbox trên thư mục này
    for (const n of numbers) await git(['update-ref', '-d', ref(n)]);
  }

  return { base: mainSha, heads, trees, result, seconds: (Date.now() - started) / 1000 };
}
