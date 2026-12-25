import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PM_TRUC_MAX_TOKENS, runPm } from '../scripts/pm-run.mjs';

const HOURLY = new Date('2026-12-25T09:15:00Z'); // 16:15 giờ VN, chia hết cho 4
const FIXED = { pmTruc: { session: 'session_01FAKETRUC' }, pmChat: { session: 'session_01FAKECHAT' }, khoiTao: { session: 'session_01FAKEKHOITAO' }, pendingArchive: [] };
const TICK = {
  ok: true, report: '', po_lines: [], pm_chat_lines: [], session_messages: [], sessions_to_open: [], archive: [], wake_check: [], merged: [], tested: [],
  steps: { deadlines: { ok: true, checked: 21 } },
};
const json = (o, code = 0) => ({ code, stdout: `${JSON.stringify(o)}\n`, stderr: '' });

/** exec giả: ghi lại thứ tự lệnh; `over` trả kết quả riêng cho lệnh khớp (gọi lại nhiều lần thì lấy lần lượt). */
function world(over = {}) {
  const calls = [];
  const exec = async (cmd, args) => {
    const line = [cmd === process.execPath ? 'node' : cmd, ...args].join(' ');
    calls.push(line);
    for (const [part, res] of Object.entries(over)) if (line.includes(part)) return Array.isArray(res) ? (res.length > 1 ? res.shift() : res[0]) : res;
    if (line.includes('pm-tick.mjs')) return json(TICK);
    if (line.includes('pm-registry.mjs show')) return json({ ok: true, registry: { fixed: FIXED, rows: [], history: [] } });
    return { code: 0, stdout: '', stderr: '' };
  };
  const run = (now = HOURLY) => runPm({ now, exec, pmRoot: '/w/pm-skill/', gameDir: '/w/happy-farm/', saveLog: () => '/tmp/pm-run.log', sleep: async () => {} });
  return { calls, run };
}

describe('pm-run: thứ tự', () => {
  it('cập nhật pm-skill rồi repo game, xong mới chạy pm-tick, cuối cùng đọc sổ', async () => {
    const w = world();
    await w.run();
    expect(w.calls).toEqual([
      'git -C /w/pm-skill/ checkout -q main',
      'git -C /w/pm-skill/ pull -q --ff-only',
      'git -C /w/happy-farm/ checkout -q main',
      'git -C /w/happy-farm/ pull -q --ff-only',
      'node /w/pm-skill/scripts/pm-tick.mjs',
      'node /w/pm-skill/scripts/pm-registry.mjs show',
    ]);
  });
  it('git pull chập chờn thì thử lại', async () => {
    const w = world({ 'pm-skill/ pull': [{ code: 1, stdout: '', stderr: 'timeout' }, { code: 0, stdout: '', stderr: '' }] });
    expect((await w.run()).ok).toBe(true);
  });
  it('git hỏng hẳn: báo lỗi, KHÔNG chạy cổng merge bằng code cũ', async () => {
    const w = world({ 'happy-farm/ pull': { code: 1, stdout: '', stderr: 'fatal: Not possible to fast-forward' } });
    const r = await w.run();
    expect(r).toMatchObject({ ok: false, pm_chat_session: 'session_01FAKECHAT' });
    expect(r.error).toMatch(/happy-farm.*fast-forward/);
    expect(w.calls.some((c) => c.includes('pm-tick'))).toBe(false);
  });
});

describe('pm-run: đầu ra gọn', () => {
  it('nhịp không có việc: chỉ còn vài trường', async () => {
    const r = await world().run(new Date('2026-12-25T10:15:00Z')); // 17:15
    expect(r).toEqual({ ok: true, check_context: [{ role: 'PM chat', session: 'session_01FAKECHAT', replace_over_percent: 65 }], log: '/tmp/pm-run.log' });
  });
  it('giữ nguyên mọi việc PM trực phải làm; confirm chạy được từ thư mục happy-farm', async () => {
    const tick = {
      ...TICK, report: 'Cần anh: x', po_lines: ['Cần anh: x'], pm_chat_lines: ['PM trực chuyển: y'], merged: [12],
      sessions_to_open: [{ type: 'review', pr: 5, title: 'T', confirm: "node scripts/pm-opened.mjs review --pr 5 --session <SESSION_ID>" }],
      session_messages: [{ session: 'session_01FAKEA', pr: 6, message: 'chạy node scripts/x.mjs', confirm: 'node scripts/pm-opened.mjs relayed --pr 6' }],
      archive: [{ issue: 7, session: 'session_01FAKEB', confirm: 'node scripts/pm-registry.mjs archive --issue 7 --pr "#8 (merged)"' }],
      wake_check: [{ session: 'session_01FAKEC', label: 'L', exhausted: false, message: 'm', confirm: 'node scripts/pm-opened.mjs woke --session session_01FAKEC' }],
    };
    const r = await world({ 'pm-tick.mjs': json(tick) }).run();
    expect(r).toMatchObject({ report: 'Cần anh: x', pm_chat_lines: ['PM trực chuyển: y'], pm_chat_session: 'session_01FAKECHAT', merged: [12] });
    expect(r.sessions_to_open[0]).toMatchObject({ type: 'review', pr: 5, title: 'T', confirm: 'node ../pm-skill/scripts/pm-opened.mjs review --pr 5 --session <SESSION_ID>' });
    expect(r.archive[0].confirm).toBe('node ../pm-skill/scripts/pm-registry.mjs archive --issue 7 --pr "#8 (merged)"');
    expect(r.wake_check[0].confirm).toBe('node ../pm-skill/scripts/pm-opened.mjs woke --session session_01FAKEC');
    expect(r.session_messages[0]).toMatchObject({ message: 'chạy node scripts/x.mjs', confirm: 'node ../pm-skill/scripts/pm-opened.mjs relayed --pr 6' });
    expect(r).not.toHaveProperty('steps');
    expect(r).not.toHaveProperty('po_lines');
  });
  it('không trường nào mới của pm-tick bị nuốt lặng lẽ', async () => {
    const r = await world({ 'pm-tick.mjs': json({ ...TICK, viec_moi: [1] }) }).run();
    expect(r.viec_moi).toEqual([1]);
  });
  it('dòng tiến độ trước JSON của pm-tick không làm hỏng việc đọc', async () => {
    const r = await world({ 'pm-tick.mjs': { code: 0, stdout: `pm-gate: #5: playwright\n${JSON.stringify({ ...TICK, report: 'R' })}\n`, stderr: '' } }).run();
    expect(r.report).toBe('R');
  });
});

describe('pm-run: lỗi', () => {
  it('pm-tick lỗi: trả đúng lỗi của nó, kèm phiên PM chat để chuyển', async () => {
    const r = await world({ 'pm-tick.mjs': json({ ok: false, error: 'GitHub sập' }, 1) }).run();
    expect(r).toEqual({ ok: false, error: 'GitHub sập', pm_chat_session: 'session_01FAKECHAT', log: '/tmp/pm-run.log' });
  });
  it('pm-tick chết không để lại JSON: lỗi rõ, có mã thoát và dòng cuối', async () => {
    const r = await world({ 'pm-tick.mjs': { code: 137, stdout: '', stderr: 'a\nKilled' } }).run();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/137.*Killed/);
  });
  it('mã thoát ≠ 0 dù JSON ghi ok:true: vẫn là lỗi', async () => {
    expect((await world({ 'pm-tick.mjs': json(TICK, 1) }).run()).ok).toBe(false);
  });
  it('đọc sổ lỗi sau khi pm-tick xong: vẫn giữ kết quả nhịp, thêm dòng lỗi vào report', async () => {
    const r = await world({ 'pm-tick.mjs': json({ ...TICK, report: 'A', merged: [3] }), 'pm-registry.mjs show': json({ ok: false, error: 'HTTP 500' }, 1) }).run();
    expect(r).toMatchObject({ ok: true, merged: [3] });
    expect(r.report).toBe('A\nLỗi hệ thống: đọc sổ #47: HTTP 500');
    expect(r).not.toHaveProperty('check_context');
  });
});

describe('pm-run: kiểm ngữ cảnh', () => {
  const roles = async (iso, over) => ((await world(over).run(new Date(iso))).check_context ?? []).map((c) => c.role);
  it('PM chat mỗi giờ; PM trực và Khởi tạo 4 giờ một lần', async () => {
    expect(await roles('2026-12-25T09:15:00Z')).toEqual(['PM chat', 'PM trực', 'Khởi tạo']); // 16:15
    for (const h of ['10', '11', '12']) expect(await roles(`2026-12-25T${h}:15:00Z`)).toEqual(['PM chat']);
    expect(await roles('2026-12-25T13:15:00Z')).toEqual(['PM chat', 'PM trực', 'Khởi tạo']); // 20:15
  });
  it('PM trực tính theo số token, không theo phần trăm (cửa sổ 200 nghìn hay 1 triệu đều đúng)', async () => {
    const r = await world().run();
    expect(r.check_context[1]).toEqual({ role: 'PM trực', session: 'session_01FAKETRUC', replace_over_tokens: PM_TRUC_MAX_TOKENS });
  });
  it('sổ chưa có Khởi tạo: vẫn liệt kê với session null để PM trực báo PO', async () => {
    const r = await world({ 'pm-registry.mjs show': json({ ok: true, registry: { fixed: { ...FIXED, khoiTao: null } } }) }).run();
    expect(r.check_context.at(-1)).toMatchObject({ role: 'Khởi tạo', session: null });
  });
});

describe('pm-run: chạy thật với git', () => {
  let dir;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });

  /** Dựng hai repo có remote, pm-tick và pm-registry là bản giả in phiên bản; remote đi trước bản clone một commit. */
  function repos(newTick) {
    dir = mkdtempSync(join(tmpdir(), 'pm-run-'));
    const scripts = fileURLToPath(new URL('../scripts', import.meta.url));
    for (const name of ['pm-skill', 'happy-farm']) {
      const src = join(dir, 'src', name);
      mkdirSync(src, { recursive: true });
      git(src, 'init', '-q', '-b', 'main');
      if (name === 'pm-skill') {
        cpSync(scripts, join(src, 'scripts'), { recursive: true });
        writeFileSync(join(src, 'scripts/pm-tick.mjs'), "console.log(JSON.stringify({ ok: true, report: 'bản cũ' }))");
        writeFileSync(join(src, 'scripts/pm-registry.mjs'), `console.log(${JSON.stringify(JSON.stringify({ ok: true, registry: { fixed: FIXED } }))})`);
      } else writeFileSync(join(src, 'a.txt'), '1');
      git(src, 'add', '-A');
      git(src, 'commit', '-qm', '1');
      git(dir, 'clone', '-q', src, join(dir, name));
    }
    const src = join(dir, 'src/pm-skill');
    writeFileSync(join(src, 'scripts/pm-tick.mjs'), newTick);
    git(src, 'commit', '-qam', '2');
    return { cwd: join(dir, 'happy-farm'), encoding: 'utf8', env: { ...process.env, PM_GAME_DIR: '' } };
  }
  const cli = ['../pm-skill/scripts/pm-run.mjs'];

  it('nhịp chạy bằng pm-tick VỪA kéo về, in đúng một dòng JSON, log giữ bản đầy đủ', () => {
    const r = spawnSync(process.execPath, cli, repos("console.error('pm-gate: #5: playwright'); console.log(JSON.stringify({ ok: true, report: 'bản mới', steps: { x: 1 } }))"));
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout.trim().split('\n')).toHaveLength(1);
    const out = JSON.parse(r.stdout);
    expect(out.report).toBe('bản mới');
    const log = readFileSync(out.log, 'utf8');
    rmSync(out.log);
    expect(log).toContain('pm-gate: #5: playwright');
    expect(log).toContain('"steps":{"x":1}');
  });
  it('pm-tick lỗi: mã thoát 1 và JSON lỗi', () => {
    const r = spawnSync(process.execPath, cli, repos("console.log(JSON.stringify({ ok: false, error: 'hỏng' })); process.exitCode = 1"));
    expect(r.status).toBe(1);
    const out = JSON.parse(r.stdout);
    rmSync(out.log);
    expect(out).toMatchObject({ ok: false, error: 'hỏng' });
  });
  it('nhịp bị dừng (hết giờ Bash): pm-tick dừng theo, không chạy mồ côi', async () => {
    const opts = repos("import fs from 'node:fs'; setInterval(() => fs.appendFileSync('nhip', '.'), 10)");
    const beat = join(opts.cwd, 'nhip');
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const child = spawn(process.execPath, cli, opts);
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    while (!existsSync(beat)) await pause(20);
    const code = await new Promise((r) => { child.on('exit', r); child.kill('SIGTERM'); });
    expect(code).toBe(1);
    const size = statSync(beat).size;
    await pause(150);
    expect(statSync(beat).size).toBe(size);
    const out = JSON.parse(stdout);
    rmSync(out.log);
    expect(out.error).toMatch(/SIGTERM/);
  });
});
