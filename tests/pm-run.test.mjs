import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_TIMEOUT_MS, PM_TRUC_MAX_TOKENS, makeExec, runPm } from '../scripts/pm-run.mjs';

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
  const timeouts = {};
  const exec = async (cmd, args, { timeoutMs } = {}) => {
    const line = [cmd === process.execPath ? 'node' : cmd, ...args].join(' ');
    calls.push(line);
    timeouts[line] = timeoutMs;
    for (const [part, res] of Object.entries(over)) {
      if (!line.includes(part)) continue;
      if (typeof res === 'function') return res();
      return Array.isArray(res) ? (res.length > 1 ? res.shift() : res[0]) : res;
    }
    if (line.includes('pm-tick.mjs')) return json(TICK);
    if (line.includes('pm-registry.mjs show')) return json({ ok: true, registry: { fixed: FIXED, rows: [], history: [] } });
    return { code: 0, stdout: '', stderr: '' };
  };
  const run = (now = HOURLY, more = {}) => runPm({ now, exec, pmRoot: '/w/pm-skill/', gameDir: '/w/happy-farm/', saveLog: () => '/tmp/pm-run.log', sleep: async () => {}, ...more });
  return { calls, timeouts, run };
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

describe('pm-run: nhịp bị dừng (SIGTERM/SIGINT)', () => {
  const killed = { code: 'SIGTERM', stdout: '', stderr: '' };
  it('dừng lúc git pull: không pull lại, không chạy lệnh nào nữa, ok:false', async () => {
    const stop = new AbortController();
    const w = world({ 'pm-skill/ pull': () => { stop.abort('SIGTERM'); return killed; } });
    const r = await w.run(HOURLY, { stop: stop.signal });
    expect(w.calls).toEqual(['git -C /w/pm-skill/ checkout -q main', 'git -C /w/pm-skill/ pull -q --ff-only']);
    expect(r).toEqual({ ok: false, error: 'nhịp bị dừng (SIGTERM) khi git pull ở /w/pm-skill/', log: '/tmp/pm-run.log' });
  });
  it('dừng lúc đang chờ để pull lại: không pull lại', async () => {
    const stop = new AbortController();
    const w = world({ 'pm-skill/ pull': { code: 1, stdout: '', stderr: 'timeout' } });
    const r = await w.run(HOURLY, { stop: stop.signal, sleep: async () => stop.abort('SIGINT') });
    expect(w.calls.filter((c) => c.includes('pull'))).toHaveLength(1);
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/nhịp bị dừng \(SIGINT\)/) });
  });
  it('dừng đúng lúc git vừa xong: vẫn không chạy pm-tick', async () => {
    const stop = new AbortController();
    const w = world({ 'happy-farm/ pull': () => { stop.abort('SIGTERM'); return { code: 0, stdout: '', stderr: '' }; } });
    const r = await w.run(HOURLY, { stop: stop.signal });
    expect(w.calls.at(-1)).toBe('git -C /w/happy-farm/ pull -q --ff-only');
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/nhịp bị dừng \(SIGTERM\)/) });
  });
  it('dừng sau khi pm-tick đã xong: giữ kết quả nhịp (việc đã làm rồi), không đọc sổ nữa', async () => {
    const stop = new AbortController();
    const w = world({ 'pm-tick.mjs': () => { stop.abort('SIGTERM'); return json({ ...TICK, merged: [3] }); } });
    const r = await w.run(HOURLY, { stop: stop.signal });
    expect(w.calls.at(-1)).toBe('node /w/pm-skill/scripts/pm-tick.mjs');
    expect(r).toMatchObject({ ok: true, merged: [3], report: expect.stringMatching(/đọc sổ #47: .*nhịp bị dừng \(SIGTERM\)/) });
  });
});

describe('pm-run: lệnh treo', () => {
  it('mỗi lệnh git có giới hạn thời gian; pm-tick thì không (nhịp có thể kéo 50 phút)', async () => {
    const w = world();
    await w.run();
    expect(GIT_TIMEOUT_MS).toBeGreaterThan(0);
    for (const [line, ms] of Object.entries(w.timeouts)) expect([line, ms]).toEqual([line, line.startsWith('git') ? GIT_TIMEOUT_MS : undefined]);
  });
  it('quá giờ: dừng cả cây tiến trình (git để lại git-remote-https giữ ống đầu ra), báo rõ', async () => {
    const start = Date.now();
    const r = await makeExec()('sh', ['-c', 'echo đang kéo >&2; sleep 30; echo xong'], { timeoutMs: 200 });
    expect(Date.now() - start).toBeLessThan(5000);
    expect(r.code).not.toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/đang kéo\n.*quá 0,2 giây/);
  });
  it('lệnh lờ SIGTERM: dừng hẳn bằng SIGKILL sau thời gian chờ', async () => {
    const start = Date.now();
    const r = await makeExec({ killGraceMs: 200 })('sh', ['-c', "trap '' TERM; while :; do sleep 0.05; done"], { timeoutMs: 200 });
    expect(Date.now() - start).toBeLessThan(5000);
    expect(r.code).toBe('SIGKILL');
  });
  it('xong trong giới hạn: kết quả nguyên vẹn', async () => {
    expect(await makeExec()('sh', ['-c', 'echo a; echo b >&2; exit 3'], { timeoutMs: 10_000 })).toEqual({ code: 3, stdout: 'a\n', stderr: 'b\n' });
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

describe('pm-run: không ghi được log', () => {
  const saveLog = () => { throw new Error('ENOSPC: hết đĩa'); };
  it('vẫn giữ kết quả nhịp, thêm dòng lỗi vào report', async () => {
    const r = await world({ 'pm-tick.mjs': json({ ...TICK, report: 'A', merged: [1] }) }).run(HOURLY, { saveLog });
    expect(r).toMatchObject({ ok: true, merged: [1], report: 'A\nLỗi hệ thống: không ghi được log: ENOSPC: hết đĩa' });
    expect(r.check_context).toHaveLength(3);
    expect(r.log).toBeUndefined();
  });
  it('pm-tick cũng lỗi: lỗi của pm-tick không bị che', async () => {
    const r = await world({ 'pm-tick.mjs': json({ ok: false, error: 'GitHub sập' }, 1) }).run(HOURLY, { saveLog });
    expect(r).toMatchObject({ ok: false, error: 'GitHub sập (không ghi được log: ENOSPC: hết đĩa)', pm_chat_session: 'session_01FAKECHAT' });
  });
});

describe('prompt PM trực khớp đầu ra của pm-run', () => {
  const doc = readFileSync(new URL('../docs/PM.md', import.meta.url), 'utf8');
  const prompt = doc.split('### Prompt PM trực')[1].split('```')[1];
  const lineOf = (start) => prompt.split('\n').find((l) => l.startsWith(start));
  it('thiếu pm_chat_session (đọc sổ lỗi): chạy lại pm-registry show, vẫn lỗi thì in cho PO', () => {
    const line = lineOf('Đầu ra thiếu `pm_chat_session`');
    expect(line).toContain('`node ../pm-skill/scripts/pm-registry.mjs show`');
    expect(line).toContain('fixed.pmChat.session');
    expect(line).toMatch(/in .*cho PO/);
  });
  it('check_context có session null: không gọi get_session (bỏ trống ID là đọc chính PM trực)', () => {
    expect(lineOf('Với mỗi mục check_context')).toMatch(/`session` null.*KHÔNG gọi get_session/);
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
  it('TMPDIR hỏng: nhịp vẫn chạy, kết quả còn nguyên', () => {
    const opts = repos("console.log(JSON.stringify({ ok: true, merged: [1] }))");
    const r = spawnSync(process.execPath, cli, { ...opts, env: { ...opts.env, TMPDIR: join(dir, 'khong-co') } });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ ok: true, merged: [1], report: expect.stringMatching(/không ghi được log: ENOENT/) });
  });
  it.each([
    ['đang git pull', 'sleep 30'],
    ['đang chờ để pull lại', 'exit 1'],
  ])('nhịp bị dừng lúc %s: thoát mã 1 ngay, không pull lại, không chạy pm-tick', async (_, firstPull) => {
    const opts = repos("import fs from 'node:fs'; fs.writeFileSync('da-chay-tick', ''); console.log(JSON.stringify({ ok: true, merged: [1] }))");
    const bin = join(dir, 'bin');
    const pulls = join(dir, 'pulls');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *pull*) echo x >> '${pulls}'; [ "$(wc -l < '${pulls}')" -gt 1 ] || ${firstPull};; esac\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const child = spawn(process.execPath, cli, { ...opts, env: { ...opts.env, PATH: `${bin}:${process.env.PATH}` } });
    let stdout = '';
    child.stdout.on('data', (d) => { stdout += d; });
    while (!existsSync(pulls)) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 200));
    const start = Date.now();
    const code = await new Promise((r) => { child.on('close', r); child.kill('SIGTERM'); });
    expect(code).toBe(1);
    expect(Date.now() - start).toBeLessThan(1500);
    const out = JSON.parse(stdout);
    rmSync(out.log);
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/nhịp bị dừng \(SIGTERM\) khi git pull/) });
    expect(readFileSync(pulls, 'utf8')).toBe('x\n');
    expect(existsSync(join(opts.cwd, 'da-chay-tick'))).toBe(false);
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
