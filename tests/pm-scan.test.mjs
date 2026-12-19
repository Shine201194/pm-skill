import { describe, expect, it } from 'vitest';
import { runScan } from '../scripts/pm-scan.mjs';
import { setFixedSession, setPoNotified } from '../scripts/lib/registry-doc.mjs';
import { issue, makeWorld, pr, REG } from './helpers.mjs';

const NOW = new Date('2026-12-02T14:00:00Z'); // 21:00 VN 02/12
function world(over = {}) {
  const w = makeWorld(over);
  return { ...w, run: (o = {}) => runScan({ client: w.client, now: NOW, readFile: w.readFile, fileExists: w.fileExists, ...o }) };
}

describe('pm-scan: ca yên', () => {
  it('không có gì → các danh sách rỗng, không đọc PR chi tiết (cổng merge lo PR)', async () => {
    const w = world({ openPrs: [pr(53)] });
    const r = await w.run();
    expect(r).toMatchObject({ ok: true, archive: [], needs_session: [], needs_po: [], po_clear: [], sprint_review_due: [], assign_work: false });
    expect(w.calls.some((c) => /pulls\/\d+|check-runs|commits\//.test(c))).toBe(false);
  });
  it('kết quả chỉ gồm các trường pm-tick dùng', async () => {
    expect(Object.keys(await world().run()).sort()).toEqual(['archive', 'assign_work', 'fixed_archive', 'needs_po', 'needs_session', 'ok', 'po_clear', 'scanned_at', 'sprint_review_due']);
  });
});

describe('pm-scan: phiên việc', () => {
  it('archive phiên có Issue đóng; Issue pm-viec chưa có phiên → mở khi còn chỗ (tối đa 3)', async () => {
    const r = await world({
      openIssues: [issue(63, { labels: [{ name: 'pm-viec' }] }), issue(65, { labels: [{ name: 'pm-viec' }] }), issue(66, { labels: [{ name: 'pm-viec' }] })],
      rowIssues: { 59: issue(59, { state: 'closed', state_reason: 'completed' }), 60: issue(60) },
    }).run();
    expect(r.archive).toEqual([{ issue: 59, session: 'session_01FAKE000000000007', pr: '— (đóng không merge)', reason: 'closed_no_merge' }]);
    // 2 hàng (1 chờ archive vẫn giữ chỗ tới khi PM trực xóa dòng sổ) → còn 1 chỗ, không vượt 3 phiên
    expect(r.needs_session.map((x) => [x.number, x.kind, x.can_start])).toEqual([[63, 'issue', true], [65, 'issue', false], [66, 'issue', false]]);
  });
  it('PR dev đã bị PM nhận lại (nhãn pm-viec trên PR) → phiên việc kind pr; PR merge thì archive hàng đó', async () => {
    const r = await world({
      openIssues: [{ ...issue(70, { labels: [{ name: 'pm-viec' }] }), pull_request: {} }],
      rowIssues: { 59: { ...issue(59, { state: 'closed' }), pull_request: { merged_at: '2026-12-02T13:00:00Z' } }, 60: issue(60) },
    }).run();
    expect(r.needs_session).toEqual([{ number: 70, kind: 'pr', title: 'Issue 70', can_start: true }]);
    expect(r.archive).toEqual([{ issue: 59, session: 'session_01FAKE000000000007', pr: '#59 (merged)', reason: 'merged' }]);
  });
  it('bỏ qua #47 dù có nhãn pm-viec', async () => {
    expect((await world({ openIssues: [issue(47, { labels: [{ name: 'pm-viec' }] })] }).run()).needs_session).toEqual([]);
  });
});

describe('pm-scan: needs-po không báo lặp', () => {
  const withPo = { openIssues: [issue(44, { title: 'UI Kho', labels: [{ name: 'needs-po' }], pull_request: {} })] };
  it('chưa báo → notify', async () => {
    const r = await world(withPo).run();
    expect(r.needs_po).toEqual([{ number: 44, title: 'UI Kho', kind: 'pr', notify: true, line: 'Cần anh quyết: #44 UI Kho — https://github.com/Shine201194/happy-farm/pull/44' }]);
  });
  it('đã báo 1 giờ trước → không báo lại; 4 giờ trước → nhắc lại', async () => {
    const a = await world({ ...withPo, registry: setPoNotified(REG, { set: [{ number: 44, at: '2026-12-02T20:00:00+07:00' }] }) }).run();
    const b = await world({ ...withPo, registry: setPoNotified(REG, { set: [{ number: 44, at: '2026-12-02T17:00:00+07:00' }] }) }).run();
    expect(a.needs_po[0].notify).toBe(false);
    expect(b.needs_po[0].notify).toBe(true);
  });
});

describe('pm-scan: hết việc (nhãn can-giao-viec trên #47 do nudge.sh gắn)', () => {
  it('có nhãn → assign_work', async () => {
    const r = await world({ registryLabels: [{ name: 'documentation' }, { name: 'can-giao-viec' }] }).run();
    expect(r.assign_work).toBe(true);
  });
});

describe('pm-scan: mốc sprint', () => {
  it('S1 đã kết thúc, chưa có v0.2.md → đến hạn', async () => {
    const r = await world().run({ now: new Date('2026-12-03T03:00:00Z') });
    expect(r.sprint_review_due).toEqual([{ sprint: 'S1', version: 'v0.2', has_pr: false }]);
  });
  it('đã có docs/reviews/v0.2.md → không còn đến hạn', async () => {
    expect((await world({ files: new Set(['v0.2.md']) }).run({ now: new Date('2026-12-03T03:00:00Z') })).sprint_review_due).toEqual([]);
  });
  it('đã có PR review mở cho sprint đó → has_pr, không mở phiên', async () => {
    const r = await world({ openPrs: [pr(90, { title: 'docs: review code v0.2' })] }).run({ now: new Date('2026-12-03T03:00:00Z') });
    expect(r.sprint_review_due).toEqual([{ sprint: 'S1', version: 'v0.2', has_pr: true }]);
  });
});

describe('pm-scan: lỗi → ném lỗi rõ ràng, không im lặng', () => {
  it('API GitHub lỗi giữa chừng', async () => {
    await expect(world({ fail: /pulls\?state=open/ }).run()).rejects.toThrow(/GitHub API lỗi.*HTTP 500/);
  });
  it('API lỗi khi đọc #47', async () => {
    await expect(world({ fail: /issues\/47/ }).run()).rejects.toThrow(/GitHub API lỗi/);
  });
  it('#47 sai cấu trúc', async () => {
    await expect(world({ registry: '# hỏng' }).run()).rejects.toThrow(/Không đọc được sổ phiên/);
  });
  it('không đọc được docs/SPRINTS.md', async () => {
    await expect(world({ sprints: null }).run()).rejects.toThrow(/SPRINTS\.md/);
  });
  it('SPRINTS.md không có bảng sprint', async () => {
    await expect(world({ sprints: '# gì đó' }).run()).rejects.toThrow(/bảng sprint/);
  });
});

describe('pm-scan: phiên PM chat cũ chờ archive', () => {
  it('đưa danh sách từ sổ #47 ra fixed_archive; không bao giờ có phiên cố định hiện tại', async () => {
    const registry = setFixedSession(setFixedSession(REG, 'pm-chat', 'session_B'), 'pm-chat', 'session_C');
    const r = await world({ registry }).run();
    expect(r.fixed_archive).toEqual([
      { role: 'fixed', session: 'session_01FAKE000000000006' },
      { role: 'fixed', session: 'session_B' },
    ]);
    expect((await world().run()).fixed_archive).toEqual([]);
  });
  it('không bao giờ đưa phiên Khởi tạo hiện tại vào fixed_archive', async () => {
    const registry = setFixedSession(setFixedSession(REG, 'pm-truc', 'session_T2'), 'khoi-tao', 'session_KT1')
      .replace('- Chờ archive: `session_01FAKE000000000004`', '- Chờ archive: `session_01FAKE000000000004`, `session_KT1`');
    const r = await world({ registry }).run();
    expect(r.fixed_archive.map((x) => x.session)).toEqual(['session_01FAKE000000000004']);
  });
});

describe('pm-scan: phụ thuộc và việc chạy một mình (PO 17/12)', () => {
  const pv = (n, o = {}) => issue(n, { labels: [{ name: 'pm-viec' }, ...(o.solo ? [{ name: 'chay-mot-minh' }] : [])], body: o.deps ? `**Phụ thuộc:** ${o.deps}\n` : '' });
  const empty = { registry: REG.replace(/\| #59[^\n]*\n/, '').replace(/\| #60[^\n]*\n/, '') };
  it('Issue có phụ thuộc còn mở → không mở phiên (blocked deps)', async () => {
    const r = await world({ ...empty, openIssues: [pv(243, { solo: false }), pv(244, { deps: '#243' })] }).run();
    expect(r.needs_session.map((x) => [x.number, x.can_start, x.blocked])).toEqual([[243, true, undefined], [244, false, 'deps']]);
  });
  it('phụ thuộc đã đóng (không còn trong Issue mở) → mở được; "—" là không phụ thuộc', async () => {
    const r = await world({ ...empty, openIssues: [pv(244, { deps: '#243, #249' }), pv(245, { deps: '—' })] }).run();
    expect(r.needs_session.map((x) => [x.number, x.can_start])).toEqual([[244, true], [245, true]]);
  });
  it('việc chạy một mình: chỉ mở khi không còn phiên nào; mở rồi thì không mở thêm việc khác', async () => {
    const r = await world({ ...empty, openIssues: [pv(243, { solo: true }), pv(245), pv(286)] }).run();
    expect(r.needs_session.map((x) => [x.number, x.can_start, x.blocked])).toEqual([[243, true, undefined], [245, false, 'solo'], [286, false, 'solo']]);
  });
  it('còn phiên đang chạy → việc một mình chờ, việc nhỏ khác vẫn mở được (không chặn hàng đợi)', async () => {
    const r = await world({ openIssues: [pv(282, { solo: true }), pv(286)] }).run();
    expect(r.needs_session.map((x) => [x.number, x.can_start, x.blocked])).toEqual([[282, false, 'solo'], [286, true, undefined]]);
  });
  it('chọn theo ưu tiên P0 → P1 → P2 rồi mới tới số Issue: việc một mình P0 không bị việc P1 số nhỏ hơn chen trước (19/12: #266 chặn #282)', async () => {
    const t = (n, p, o) => ({ ...pv(n, o), title: `[S6][${p}] Issue ${n}` });
    const r = await world({ ...empty, openIssues: [t(266, 'P1'), t(282, 'P0', { solo: true }), t(283, 'P1', { solo: true })] }).run();
    expect(r.needs_session.map((x) => [x.number, x.can_start, x.blocked])).toEqual([[282, true, undefined], [266, false, 'solo'], [283, false, 'solo']]);
  });
  it('không ghi P trong tiêu đề → xếp sau P2; cùng mức thì số nhỏ trước', async () => {
    const t = (n, p) => ({ ...pv(n), title: p ? `[${p}] Issue ${n}` : `Issue ${n}` });
    const r = await world({ ...empty, openIssues: [t(10), t(11, 'P2'), t(12, 'P0'), t(13, 'P0')] }).run();
    expect(r.needs_session.map((x) => x.number)).toEqual([12, 13, 11, 10]);
  });
  it('đang có phiên của việc một mình → không mở thêm gì', async () => {
    const r = await world({ rowIssues: { 59: issue(59, { labels: [{ name: 'chay-mot-minh' }] }), 60: issue(60) }, openIssues: [pv(286)] }).run();
    expect(r.needs_session.map((x) => [x.number, x.can_start, x.blocked])).toEqual([[286, false, 'solo']]);
  });
});
