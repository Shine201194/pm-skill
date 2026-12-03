import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createClient } from '../scripts/lib/gh.mjs';
import { parseRegistry, setPoNotified } from '../scripts/lib/registry-doc.mjs';
import { runRegistry } from '../scripts/pm-registry.mjs';

const BODY = readFileSync(new URL('./fixtures/registry-47.md', import.meta.url), 'utf8').replace(/\n$/, '');
const NOW = new Date('2026-12-02T12:30:45Z'); // 19:30:45 giờ VN, 02/12

function fake({ body = BODY, failGet = false, failPatch = false, echo = true, badReply = false } = {}) {
  const state = { body, patches: [] };
  const client = createClient(async (method, path, opt) => {
    if (method === 'GET') {
      if (failGet) throw new Error('GitHub API lỗi: GET ' + path);
      return { number: 47, body: state.body };
    }
    if (failPatch) throw new Error('GitHub API lỗi: PATCH ' + path);
    state.patches.push(opt.body);
    state.body = echo === 'stored' || echo ? opt.body : 'khác'; // echo=false: GitHub thật sự lưu nội dung khác
    return { number: 47, body: badReply || !echo ? 'khác' : opt.body };
  });
  return { state, client };
}
const run = (argv, f, extra = {}) => runRegistry(argv, { client: f.client, now: NOW, ...extra });

describe('pm-registry', () => {
  it('show: in cấu trúc đã parse', async () => {
    const f = fake();
    const r = await run(['show'], f);
    expect(r.registry.rows).toHaveLength(2);
    expect(f.state.patches).toHaveLength(0);
  });
  it('add-session: ghi một lần PATCH, giờ mở mặc định = giờ VN hiện tại', async () => {
    const f = fake();
    await run(['add-session', '--issue', '63', '--session', 'session_ABC', '--model', 'sonnet'], f);
    expect(f.state.patches).toHaveLength(1);
    expect(parseRegistry(f.state.body).rows.at(-1)).toMatchObject({ issue: 63, openedAt: '02/12 19:30', status: 'đang làm' });
  });
  it('archive + update-session + set-fixed', async () => {
    const f = fake();
    await run(['update-session', '--issue', '59', '--pr', '#62'], f);
    await run(['archive', '--issue', '59', '--pr', '#62 (merged)'], f);
    await run(['set-fixed', '--role', 'pm-truc', '--session', 'session_NEW'], f);
    const r = parseRegistry(f.state.body);
    expect(r.rows.map((x) => x.issue)).toEqual([60]);
    expect(r.history.at(-1)).toMatchObject({ issue: 59, pr: '#62 (merged)', archivedAt: '02/12 19:30' });
    expect(r.fixed.pmTruc.session).toBe('session_NEW');
  });
  it('apply-scan KHÔNG xóa dòng phiên việc (PM trực xóa bằng `archive` sau khi archive_session thành công, review pm-skill#1)', async () => {
    const f = fake();
    const scan = { ok: true, scanned_at: '2026-12-02T19:00:00+07:00', archive: [{ issue: 59, pr: '#62 (merged)' }], needs_po: [], po_clear: [] };
    const r = await run(['apply-scan', '--file', '-'], f, { readInput: async () => JSON.stringify(scan) });
    expect(r.ok).toBe(true);
    expect(parseRegistry(f.state.body).rows.map((x) => x.issue)).toEqual([59, 60]);
  });
  it('apply-scan với scan lỗi (ok:false) hoặc JSON hỏng: lỗi, không ghi', async () => {
    const f = fake();
    await expect(run(['apply-scan', '--file', '-'], f, { readInput: async () => '{"ok":false,"error":"x"}' })).rejects.toThrow(/scan lỗi/);
    await expect(run(['apply-scan', '--file', '-'], f, { readInput: async () => 'không phải json' })).rejects.toThrow(/JSON/);
    expect(f.state.patches).toHaveLength(0);
  });
  it('apply-scan ghi mốc đã báo PO và xóa mốc đã hết needs-po', async () => {
    const f = fake({ body: setPoNotified(BODY, { set: [{ number: 7, at: '2026-12-02T10:00:00+07:00' }] }) });
    const scan = { ok: true, scanned_at: '2026-12-02T19:00:00+07:00', archive: [], needs_po: [{ number: 44, notify: true }, { number: 45, notify: false }], po_clear: [7] };
    await run(['apply-scan', '--file', '-'], f, { readInput: async () => JSON.stringify(scan) });
    expect(parseRegistry(f.state.body).poNotified).toEqual([{ number: 44, at: '2026-12-02T19:00:00+07:00' }]);
  });
  it('po-notified: ghi mốc cho danh sách số, xóa số theo --clear', async () => {
    const f = fake({ body: setPoNotified(BODY, { set: [{ number: 7, at: '2026-12-02T10:00:00+07:00' }] }) });
    await run(['po-notified', '--issues', '44,46', '--clear', '7'], f);
    expect(parseRegistry(f.state.body).poNotified).toEqual([
      { number: 44, at: '2026-12-02T19:30:45+07:00' }, { number: 46, at: '2026-12-02T19:30:45+07:00' },
    ]);
    await expect(run(['po-notified', '--issues', 'a,b'], f)).rejects.toThrow(/--issues/);
  });
  it('--dry-run không PATCH, trả body mới', async () => {
    const f = fake();
    const r = await run(['set-fixed', '--role', 'pm-chat', '--session', 'session_NEWCHAT', '--dry-run'], f);
    expect(f.state.patches).toHaveLength(0);
    expect(r.dryRun).toBe(true);
    expect(parseRegistry(r.body).fixed.pmChat.session).toBe('session_NEWCHAT');
  });
  it('--body-file đọc và ghi file thay vì Issue', async () => {
    const f = fake({ failGet: true, failPatch: true });
    const files = { 'x.md': BODY };
    const fs = { read: async (p) => files[p], write: async (p, c) => { files[p] = c; } };
    await run(['set-fixed', '--role', 'pm-chat', '--session', 'session_NEWCHAT', '--body-file', 'x.md'], f, { fs });
    expect(parseRegistry(files['x.md']).fixed.pmChat.session).toBe('session_NEWCHAT');
  });
  it('lỗi mạng khi đọc #47: ném lỗi, không ghi', async () => {
    const f = fake({ failGet: true });
    await expect(run(['archive', '--issue', '59', '--pr', 'x'], f)).rejects.toThrow(/GitHub API lỗi/);
  });
  it('lỗi mạng khi ghi: ném lỗi', async () => {
    const f = fake({ failPatch: true });
    await expect(run(['set-fixed', '--role', 'pm-chat', '--session', 'session_NEWCHAT'], f)).rejects.toThrow(/PATCH/);
  });
  it('GitHub lưu nội dung khác với bản đã gửi: báo lỗi (không tin ghi thành công)', async () => {
    const f = fake({ echo: false });
    await expect(run(['set-fixed', '--role', 'pm-chat', '--session', 'session_NEWCHAT'], f)).rejects.toThrow(/không khớp/);
  });
  it('phản hồi PATCH lệch nhưng đọc lại #47 thấy đúng bản đã gửi: coi là thành công (lỗi giả đã gặp khi chạy thật)', async () => {
    const f = fake({ badReply: true });
    const r = await run(['set-fixed', '--role', 'pm-chat', '--session', 'session_NEWCHAT'], f);
    expect(r.ok).toBe(true);
    expect(parseRegistry(f.state.body).fixed.pmChat.session).toBe('session_NEWCHAT');
  });
  it('GitHub tự thêm chân "Generated by Claude Code" vào cuối #47: vẫn coi là ghi thành công', async () => {
    const FOOTER = '\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_\n';
    const f = fake();
    const client = createClient(async (method, path, opt) => {
      if (method === 'GET') return { number: 47, body: f.state.body };
      f.state.body = opt.body + FOOTER;
      return { number: 47, body: f.state.body };
    });
    const r = await runRegistry(['set-fixed', '--role', 'pm-chat', '--session', 'session_NEWCHAT'], { client, now: NOW });
    expect(r.ok).toBe(true);
    // Ghi lần hai trên nội dung đã có chân: vẫn thành công, không cộng dồn chân
    const r2 = await runRegistry(['set-fixed', '--role', 'pm-truc', '--session', 'session_NEWTRUC'], { client, now: NOW });
    expect(r2.ok).toBe(true);
    expect(f.state.body.match(/Generated by \[Claude Code\]/g)).toHaveLength(1);
  });
  it('archived-fixed: xóa phiên PM chat cũ khỏi danh sách chờ archive (PM trực chạy sau archive_session)', async () => {
    const f = fake();
    await run(['set-fixed', '--role', 'pm-chat', '--session', 'session_NEWCHAT'], f);
    expect(parseRegistry(f.state.body).fixed.pendingArchive).toEqual(['session_01FAKE000000000006']);
    await run(['archived-fixed', '--session', 'session_01FAKE000000000006'], f);
    expect(parseRegistry(f.state.body).fixed.pendingArchive).toEqual([]);
    await expect(run(['archived-fixed'], f)).rejects.toThrow(/--session/);
  });
  it('lệnh lạ hoặc thiếu đối số: lỗi rõ ràng, có hướng dẫn', async () => {
    const f = fake();
    await expect(run(['bay-len-troi'], f)).rejects.toThrow(/Lệnh không hợp lệ/);
    await expect(run([], f)).rejects.toThrow(/Lệnh không hợp lệ/);
    await expect(run(['archive'], f)).rejects.toThrow(/--issue/);
    await expect(run(['add-session', '--issue', 'abc', '--session', 's', '--model', 'sonnet'], f)).rejects.toThrow(/--issue/);
  });
});
