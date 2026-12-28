import { describe, expect, it } from 'vitest';
import { decideGate } from '../scripts/lib/gate.mjs';
import { runTick } from '../scripts/lib/tick.mjs';

// 03/12/2026 05:15 giờ VN = 02/12 22:15Z (phút 15 → nhịp có nhắc hạn); 05:45 VN = nhịp :45 (không nhắc hạn).
const AT_15 = new Date('2026-12-02T22:15:00Z');
const AT_45 = new Date('2026-12-02T22:45:00Z');
const AFTER_MIDNIGHT = new Date('2026-12-02T17:15:00Z'); // 03/12 00:15 giờ VN

const emptyScan = (o = {}) => ({ ok: true, scanned_at: '2026-12-03T05:15:00+07:00', archive: [], needs_session: [], needs_po: [], sprint_review_due: [], assign_work: false, tre_han: [], ...o });
const emptyGate = (actions = []) => ({ ok: true, main: 'm1', actions, waiting: [] });
const act = (pr, action, extra = {}) => ({ pr, title: `PR ${pr}`, author: 'luthecat0202', action, reason: 'x', ...extra });

/** Dựng deps giả: ghi lại thứ tự gọi; `gates` là danh sách kết quả lần lượt của gate (lần 2 sau khi test). */
function world({ scan = emptyScan(), gates = [emptyGate()], daily = { done: true, lines: ['📅 Tổng kết ngày 02/12/2026'] }, fail = {}, finished = [], deadlines = { ok: true, ops: [] }, relays = [], wake = [], questions = [], batch } = {}) {
  const calls = [];
  const log = (name, ...a) => { calls.push([name, ...a]); if (fail[name]) throw new Error(fail[name]); };
  let g = 0;
  const deps = {
    scan: async () => { log('scan'); return scan; },
    applyScan: async (s) => log('applyScan', s.scanned_at),
    gate: async () => { log('gate'); return gates[Math.min(g++, gates.length - 1)]; },
    notify: async (n) => log('notify', n),
    takeover: async (n) => log('takeover', n),
    test: async (n) => log('test', n),
    merge: async (n) => { log('merge', n); return { ok: true, merged: true, pr: n }; },
    batch: async (ns, ms) => { log('batch', ns, ms); return batch; },
    marker: async (n, marker) => log('marker', n, marker),
    deadlines: async () => { log('deadlines'); return deadlines; },
    dailyDone: async (key) => { log('dailyDone', key); return daily.done; },
    daily: async () => { log('daily'); return { lines: daily.lines }; },
    markDaily: async (key) => log('markDaily', key),
    sprintDispatched: async (name) => { log('sprintDispatched', name); return false; },
    finishedSessions: async () => { log('finishedSessions'); return finished; },
    failRelays: async () => { log('failRelays'); return relays; },
    wakeCandidates: async () => { log('wakeCandidates'); return wake; },
    questions: async () => { log('questions'); return questions; },
  };
  return { deps, calls, names: () => calls.map((c) => c[0]) };
}

describe('runTick: thứ tự', () => {
  it('quét → gate → test → gate lại → merge → nhắc hạn (nhịp :15) → tổng kết (nếu chưa)', async () => {
    const w = world({ gates: [emptyGate([act(1, 'test')]), emptyGate([act(1, 'merge')])], daily: { done: false, lines: ['L1'] } });
    await runTick({ now: AFTER_MIDNIGHT, deps: w.deps });
    expect(w.names().filter((n) => !['dailyDone'].includes(n))).toEqual(['scan', 'applyScan', 'gate', 'test', 'gate', 'merge', 'finishedSessions', 'deadlines', 'daily', 'markDaily', 'failRelays', 'questions', 'wakeCandidates']);
  });
  it('không có test nào thì không gate lần 2', async () => {
    const w = world({ gates: [emptyGate([act(2, 'merge')])] });
    await runTick({ now: AT_45, deps: w.deps });
    expect(w.names().filter((n) => n === 'gate')).toHaveLength(1);
    expect(w.calls).toContainEqual(['merge', 2]);
  });
});

describe('runTick: Hỏi PM (PO 18/12)', () => {
  const q = (issue, stage) => ({ issue, stage, author: 'Lycat0202', at: '2026-12-02T17:00:00Z', url: `https://github.com/x/issues/${issue}#c`, text: `Hỏi PM: câu #${issue}` });
  it('nhịp :15: câu mới và câu nhắc lại → PM chat; quá 4 giờ → báo PO (Cần anh quyết, cũng chuyển PM chat)', async () => {
    const w = world({ questions: [q(5, 'new'), q(6, 'remind'), q(7, 'po')] });
    const r = await runTick({ now: AFTER_MIDNIGHT, deps: w.deps });
    expect(r.pm_chat_lines).toContain('PM trực chuyển: Hỏi PM trên #5 (Lycat0202): Hỏi PM: câu #5 — https://github.com/x/issues/5#c. Trả lời bằng bình luận bắt đầu "Trả lời PM:" trên cùng Issue/PR.');
    expect(r.pm_chat_lines).toContain('PM trực chuyển: (nhắc lại, chưa trả lời sau 2 giờ) Hỏi PM trên #6 (Lycat0202): Hỏi PM: câu #6 — https://github.com/x/issues/6#c. Trả lời bằng bình luận bắt đầu "Trả lời PM:" trên cùng Issue/PR.');
    expect(r.po_lines).toContain('Cần anh quyết: câu hỏi trên #7 (Lycat0202) chưa được PM trả lời sau 4 giờ: https://github.com/x/issues/7#c');
    expect(r.pm_chat_lines.filter((l) => l.includes('#7'))).toHaveLength(1);
  });
  it('nhịp :45 không đọc câu hỏi; lỗi đọc → Lỗi hệ thống', async () => {
    const a = world({ questions: [q(5, 'new')] });
    await runTick({ now: AT_45, deps: a.deps });
    expect(a.names()).not.toContain('questions');
    const b = world({ fail: { questions: 'API 502' } });
    const r = await runTick({ now: AFTER_MIDNIGHT, deps: b.deps });
    expect(r.po_lines).toContain('Lỗi hệ thống: đọc câu hỏi "Hỏi PM:": API 502');
  });
});

describe('runTick: test gộp (PO 22/12)', () => {
  const g = (acts, batch) => ({ ...emptyGate(acts), batch });
  it('≥ 2 PR đủ duyệt → một lượt gộp (tối đa 4), không test riêng từng PR nữa', async () => {
    const w = world({ gates: [g([1, 2, 3, 4, 5].map((n) => act(n, 'test')), [1, 2, 3, 4, 5]), g([act(5, 'test')], [5])], batch: { ok: true, result: 'PASS', merged: [1, 2, 3, 4] } });
    const r = await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => c[0] === 'batch')).toEqual([['batch', [1, 2, 3, 4], 2_700_000]]);
    expect(w.calls.filter((c) => c[0] === 'test')).toEqual([['test', 5]]);
    expect(r.merged).toEqual([1, 2, 3, 4]);
    expect(r.tested).toEqual([1, 2, 3, 4, 5]);
  });
  it('chỉ một PR đủ duyệt → test riêng như cũ', async () => {
    const w = world({ gates: [g([act(1, 'test')], [1]), g([act(1, 'merge')], [])] });
    await runTick({ now: AT_45, deps: w.deps });
    expect(w.names()).not.toContain('batch');
    expect(w.calls).toContainEqual(['test', 1]);
  });
  it('gộp đỏ → quay về test riêng trong cùng nhịp', async () => {
    const w = world({ gates: [g([act(1, 'test'), act(2, 'test')], [1, 2]), g([act(1, 'test'), act(2, 'test')], [])], batch: { ok: true, result: 'FAIL', merged: [] } });
    const r = await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => c[0] === 'test').map((c) => c[1])).toEqual([1, 2]);
    expect(r.merged).toEqual([]);
  });
  it('báo động khi merge dở dang, luật đổi, và lỗi hệ thống đều vào báo cáo', async () => {
    const gates = [g([act(1, 'test'), act(2, 'test')], [1, 2]), emptyGate()];
    const a = await runTick({ now: AT_45, deps: world({ gates, batch: { ok: true, result: 'PASS', merged: [1], alert: 'dừng giữa chừng', ruleChanges: [{ pr: 1, title: 'Luật X' }] } }).deps });
    expect(a.po_lines).toContain('Lỗi hệ thống: test gộp: dừng giữa chừng');
    expect(a.po_lines.some((l) => l.startsWith('Luật đã đổi: PR #1 Luật X'))).toBe(true);
    const c = await runTick({ now: AT_45, deps: world({ gates, batch: { ok: true, result: 'PASS', merged: [], reason: 'main đổi trong lúc test', reportErrors: [{ pr: 9, error: 'HTTP 500' }] } }).deps });
    expect(c.po_lines).toContain('Lỗi hệ thống: test gộp #1, #2 xanh nhưng không merge được: main đổi trong lúc test (nhịp sau test lại)');
    expect(c.po_lines.some((l) => l.includes('không đăng được PR #9 lên #104'))).toBe(true);
    const b = await runTick({ now: AT_45, deps: world({ gates, fail: { batch: 'sandbox hỏng' } }).deps });
    expect(b.po_lines).toContain('Lỗi hệ thống: test gộp #1, #2: sandbox hỏng');
  });
});

describe('runTick: test và merge', () => {
  it('tối đa 4 PR test mỗi nhịp (cũ nhất trước)', async () => {
    const w = world({ gates: [emptyGate([act(5, 'test'), act(6, 'test'), act(7, 'test'), act(8, 'test'), act(9, 'test')])] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => c[0] === 'test').map((c) => c[1])).toEqual([5, 6, 7, 8]);
    expect(out.ok).toBe(true);
  });
  it('4 PR sẵn sàng: test đủ 4 nếu ngân sách còn; dừng sớm khi còn < 2400 giây (PO 10/12, 28/12)', async () => {
    const run = async (spent) => {
      let t = 0;
      const w = world({ gates: [emptyGate([act(5, 'test'), act(6, 'test'), act(7, 'test'), act(8, 'test')])] });
      const tested = [];
      w.deps.clock = () => t;
      w.deps.test = async (n) => { tested.push(n); t += spent; };
      await runTick({ now: AT_45, deps: w.deps });
      return tested;
    };
    expect(await run(100_000)).toEqual([5, 6, 7, 8]); // sau 3 PR còn 2400 giây ≥ 2400
    expect(await run(120_000)).toEqual([5, 6, 7]); // sau 3 PR còn 2340 giây < 2400
    expect(await run(200_000)).toEqual([5, 6]); // sau 2 PR còn 2300 giây < 2400
  });
  it('ưu tiên test PR đã review ĐẠT (chỉ cần test lại vì main đổi), rồi mới tới PR cũ hơn (04/12: #161 chờ 2 nhịp)', async () => {
    const fresh = { reason: 'chưa có pm-test cho head' };
    const ready = { reason: 'main đã đổi kể từ lần test gần nhất' };
    const w = world({ gates: [emptyGate([act(5, 'test', fresh), act(6, 'test', fresh), act(9, 'test', ready)])] });
    await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => c[0] === 'test').map((c) => c[1])).toEqual([9, 5, 6]);
  });
  it('test xong PR nào merge ngay PR đó, rồi mới test PR kế tiếp trên main mới (2 merge mỗi nhịp)', async () => {
    const ready = { reason: 'main đã đổi kể từ lần test gần nhất' };
    const w = world({ gates: [
      emptyGate([act(5, 'test', ready), act(6, 'test', ready)]),
      emptyGate([act(5, 'merge'), act(6, 'test', ready)]),
      emptyGate([act(6, 'merge')]),
    ] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => ['test', 'gate', 'merge'].includes(c[0]))).toEqual([['gate'], ['test', 5], ['gate'], ['merge', 5], ['test', 6], ['gate'], ['merge', 6]]);
    expect(out.merged).toEqual([5, 6]);
  });
  it('PR đã sẵn sàng merge thì merge TRƯỚC khi test PR khác; main đổi thì đọc lại cổng rồi mới chọn PR test', async () => {
    const w = world({ gates: [
      emptyGate([act(2, 'merge'), act(3, 'test')]),
      emptyGate([act(3, 'test')]),
      emptyGate([act(3, 'merge')]),
    ] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => ['test', 'gate', 'merge'].includes(c[0]))).toEqual([['gate'], ['merge', 2], ['gate'], ['test', 3], ['gate'], ['merge', 3]]);
    expect(out.merged).toEqual([2, 3]);
  });
  it('đọc lại cổng lỗi SAU khi đã merge → không ném, vẫn giữ dòng "Luật đã đổi" và "Lỗi hệ thống: đọc lại cổng" (review PR #22)', async () => {
    const w = world({ gates: [emptyGate([act(2, 'merge'), act(3, 'test', { reason: 'main đã đổi kể từ lần test gần nhất' })])] });
    let g = 0;
    w.deps.gate = async () => { w.calls.push(['gate']); if (g++ > 0) throw new Error('gh 502'); return emptyGate([act(2, 'merge'), act(3, 'test', { reason: 'main đã đổi kể từ lần test gần nhất' })]); };
    w.deps.merge = async (n) => { w.calls.push(['merge', n]); return { ok: true, merged: true, pr: n, ruleChange: { title: 'luật X' } }; };
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.merged).toEqual([2]);
    expect(out.po_lines.some((l) => l.startsWith('Luật đã đổi: PR #2'))).toBe(true);
    expect(out.po_lines.some((l) => l.startsWith('Lỗi hệ thống: đọc lại cổng'))).toBe(true);
    expect(w.calls.filter((c) => c[0] === 'test')).toEqual([]);
  });
  it('merge không thành (merged:false hoặc lỗi) → chỉ thử một lần mỗi nhịp', async () => {
    const w = world({ gates: [emptyGate([act(4, 'merge'), act(5, 'test')]), emptyGate([act(4, 'merge')])], fail: { merge: 'HTTP 405' } });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => c[0] === 'merge')).toHaveLength(1);
    expect(out.po_lines.filter((l) => l.startsWith('Lỗi hệ thống: merge PR #4'))).toHaveLength(1);
  });
  it('PR thứ hai không còn là "test" sau khi main đổi (vd conflict) → không test', async () => {
    const ready = { reason: 'main đã đổi kể từ lần test gần nhất' };
    const w = world({ gates: [
      emptyGate([act(5, 'test', ready), act(6, 'test', ready)]),
      emptyGate([act(5, 'merge'), act(6, 'conflict')]),
    ] });
    await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => c[0] === 'test').map((c) => c[1])).toEqual([5]);
  });
  it('ngân sách test cả nhịp 2700 giây: một PR được dùng hết, PR sau nhận phần còn lại; còn < 2400 giây thì để nhịp sau (28/12: hai bộ e2e v1.2 + v1.3 mất 41 phút, trần 1800 giây cắt giữa chừng)', async () => {
    const mk = (spent) => {
      let t = 0;
      const w = world({ gates: [emptyGate([act(5, 'test'), act(6, 'test')])] });
      const budgets = [];
      w.deps.clock = () => t;
      w.deps.test = async (n, budgetMs) => { budgets.push([n, budgetMs]); t += spent; };
      return { w, budgets };
    };
    const a = mk(300_000);
    await runTick({ now: AT_45, deps: a.w.deps });
    expect(a.budgets).toEqual([[5, 2_700_000], [6, 2_400_000]]);
    const b = mk(301_000);
    await runTick({ now: AT_45, deps: b.w.deps });
    expect(b.budgets).toEqual([[5, 2_700_000]]);
    const e = mk(60_000);
    await runTick({ now: AT_45, deps: e.w.deps });
    expect(e.budgets).toEqual([[5, 2_700_000], [6, 2_640_000]]);
    const d = mk(1_700_000);
    await runTick({ now: AT_45, deps: d.w.deps });
    expect(d.budgets).toEqual([[5, 2_700_000]]);
    const c = mk(2_460_000);
    await runTick({ now: AT_45, deps: c.w.deps });
    expect(c.budgets).toEqual([[5, 2_700_000]]);
  });
  it('conflict/notify → nhắc tác giả; takeover → chỉ gắn nhãn (phiên việc cho PR đến từ scan.needs_session)', async () => {
    const w = world({ gates: [emptyGate([act(3, 'conflict'), act(4, 'notify', { kind: 'protected' }), act(8, 'takeover')])] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(w.calls.filter((c) => c[0] === 'notify').map((c) => c[1])).toEqual([3, 4]);
    expect(w.calls).toContainEqual(['takeover', 8]);
    expect(out.sessions_to_open).toEqual([]);
  });
  it('PR đã nhận lại (scan.needs_session kind pr) → phiên việc prompt takeover, ghi sổ sau khi mở', async () => {
    const scan = emptyScan({ needs_session: [{ number: 8, kind: 'pr', title: 'PR 8', can_start: true }] });
    const out = await runTick({ now: AT_45, deps: world({ scan }).deps });
    expect(out.sessions_to_open).toEqual([{ type: 'work', pr: 8, model: 'sonnet', title: 'PM PR #8: nhận lại', prompt: 'takeover', confirm: 'node scripts/pm-registry.mjs add-session --issue 8 --session <SESSION_ID> --model sonnet' }]);
  });
  it('lỗi một bước test/merge → dòng "Lỗi hệ thống", tick vẫn chạy tiếp', async () => {
    const w = world({ gates: [emptyGate([act(5, 'test'), act(9, 'merge')])], fail: { test: 'sandbox thiếu unshare' } });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.po_lines).toContain('Lỗi hệ thống: test PR #5: sandbox thiếu unshare');
    expect(w.calls.some((c) => c[0] === 'merge')).toBe(true);
  });
  it('scan lỗi → ném lỗi (cliMain báo "Lỗi hệ thống")', async () => {
    const w = world({ fail: { scan: 'GitHub 500' } });
    await expect(runTick({ now: AT_45, deps: w.deps })).rejects.toThrow('GitHub 500');
  });
});

describe('runTick: mở phiên (sessions_to_open), không mở trùng', () => {
  it('gate.prechecks → mở Opus xem hình trước; còn trong danh sách thì nhịp sau đưa lại; PR vừa merge trong nhịp thì bỏ (PO 22/12)', async () => {
    const g = { ...emptyGate([act(9, 'merge')]), prechecks: [{ pr: 7, head: 'h7' }, { pr: 9, head: 'h9' }] };
    const want = [{
      type: 'precheck', pr: 7, head: 'h7', model: 'claude-opus-5-6', effort: 'low', title: 'PM xem hình trước: PR #7', prompt: 'visual-precheck',
      confirm: 'node scripts/pm-opened.mjs precheck --pr 7 --head h7 --session <SESSION_ID>',
    }];
    for (let k = 0; k < 2; k++) expect((await runTick({ now: AT_45, deps: world({ gates: [g] }).deps })).sessions_to_open).toEqual(want);
  });
  it('review: model/effort/title theo gate; KHÔNG tự đăng dấu, trả lệnh confirm để đăng sau khi mở được (D-032)', async () => {
    const w = world({ gates: [emptyGate([act(7, 'review', { reviewer: 'opus', effort: 'low', head: 'h7' }), act(8, 'review', { reviewer: 'sonnet', effort: 'medium', head: 'h8' })])] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.sessions_to_open).toEqual([
      expect.objectContaining({ type: 'review', pr: 7, model: 'opus', effort: 'low', title: 'PM review Opus: PR #7', prompt: 'review' }),
      expect.objectContaining({ type: 'review', pr: 8, model: 'sonnet', effort: 'medium', title: 'PM review Sonnet: PR #8', prompt: 'review' }),
    ]);
    expect(out.sessions_to_open[0].confirm).toBe('node scripts/pm-opened.mjs review --pr 7 --head h7 --reviewer opus --session <SESSION_ID>');
    expect(w.names()).not.toContain('marker');
  });
  it('merge PR đổi luật → báo cáo có dòng "Luật đã đổi" (D-034)', async () => {
    const w = world({ gates: [emptyGate([act(9, 'merge')])] });
    w.deps.merge = async (n) => ({ ok: true, merged: true, pr: n, ruleChange: { title: 'docs(luật): X', files: ['AGENTS.md'] } });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.po_lines).toContain('Luật đã đổi: PR #9 docs(luật): X (Opus duyệt) — xem #104');
  });
  it('đổi luật nhưng đăng Report lỗi → báo cáo có cả dòng đổi luật lẫn dòng lỗi', async () => {
    const w = world({ gates: [emptyGate([act(9, 'merge')])] });
    w.deps.merge = async (n) => ({ ok: true, merged: true, pr: n, ruleChange: { title: 'X', files: ['AGENTS.md'] }, reportError: 'HTTP 502' });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.merged).toEqual([9]);
    expect(out.po_lines).toContain('Luật đã đổi: PR #9 X (Opus duyệt) — xem #104');
    expect(out.po_lines).toContain('Lỗi hệ thống: không đăng được PR #9 lên #104 (HTTP 502) — PM chat đăng tay');
  });
  it('review hình ảnh → phiên Opus prompt review-visual, title ghi (hình ảnh)', async () => {
    const w = world({ gates: [emptyGate([act(5, 'review', { reviewer: 'opus', effort: 'high', head: 'h5', visual: true })])] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.sessions_to_open[0]).toMatchObject({ type: 'review', pr: 5, model: 'opus', prompt: 'review-visual', title: 'PM review Opus (hình ảnh): PR #5' });
  });
  it('PR vừa merge trong nhịp này không còn được mở phiên review', async () => {
    const w = world({ gates: [emptyGate([act(7, 'review', { reviewer: 'opus', effort: 'low', head: 'h7' }), act(8, 'merge')])] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.merged).toEqual([8]);
    expect(out.sessions_to_open.map((s) => s.pr)).toEqual([7]);
  });
  it('phiên việc pm-viec từ scan (chỉ can_start)', async () => {
    const scan = emptyScan({ needs_session: [{ number: 40, title: 'A', can_start: true }, { number: 41, title: 'B', can_start: false, blocked: 'full' }] });
    const out = await runTick({ now: AT_45, deps: world({ scan }).deps });
    expect(out.sessions_to_open).toEqual([expect.objectContaining({ type: 'work', issue: 40, model: 'sonnet', title: 'PM #40: A', prompt: 'work', confirm: 'node scripts/pm-registry.mjs add-session --issue 40 --session <SESSION_ID> --model sonnet' })]);
  });
  it('mốc sprint: mở một phiên Opus khi chưa có PR/dấu đã mở; không mở lại khi đã có dấu', async () => {
    const scan = emptyScan({ sprint_review_due: [{ sprint: 'S1', version: 'v0.2', has_pr: false }, { sprint: 'S2', version: 'v0.3', has_pr: true }] });
    const w = world({ scan });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.sessions_to_open).toEqual([expect.objectContaining({ type: 'sprint', sprint: 'S1', model: 'sonnet', effort: 'high', prompt: 'sprint', title: 'Mốc sprint S1', confirm: 'node scripts/pm-opened.mjs sprint --sprint S1 --session <SESSION_ID>' })]);
    const w2 = world({ scan });
    w2.deps.sprintDispatched = async () => true;
    expect((await runTick({ now: AT_45, deps: w2.deps })).sessions_to_open).toEqual([]);
  });
});

describe('runTick: mỗi lần chỉ một phiên mốc sprint (vụ 09/12 mở S3, S4, S5 cùng lúc)', () => {
  const due = [{ sprint: 'S3', version: 'v0.4', has_pr: false }, { sprint: 'S4', version: 'v0.5', has_pr: false }, { sprint: 'S5', version: 'v0.6', has_pr: false }];
  it('nhiều sprint quá hạn: chỉ mở sprint sớm nhất', async () => {
    const out = await runTick({ now: AT_45, deps: world({ scan: emptyScan({ sprint_review_due: due }) }).deps });
    expect(out.sessions_to_open.filter((x) => x.type === 'sprint').map((x) => x.sprint)).toEqual(['S3']);
  });
  it('sprint sớm nhất đang làm (đã có dấu hoặc PR) → không mở sprint sau', async () => {
    const w = world({ scan: emptyScan({ sprint_review_due: due }) });
    w.deps.sprintDispatched = async (s) => s === 'S3';
    expect((await runTick({ now: AT_45, deps: w.deps })).sessions_to_open.filter((x) => x.type === 'sprint')).toEqual([]);
    const w2 = world({ scan: emptyScan({ sprint_review_due: [{ ...due[0], has_pr: true }, due[1]] }) });
    expect((await runTick({ now: AT_45, deps: w2.deps })).sessions_to_open.filter((x) => x.type === 'sprint')).toEqual([]);
  });
});

describe('runTick: báo cáo cho PO (in trong phiên PM trực)', () => {
  it('không có gì → báo cáo rỗng', async () => {
    const out = await runTick({ now: AT_45, deps: world().deps });
    expect(out).toMatchObject({ ok: true, report: '', po_lines: [], sessions_to_open: [], merged: [] });
  });
  it('gồm "Cần anh quyết" từ scan, ask_po (PR của PM CẦN SỬA 3 lần) và lỗi hệ thống', async () => {
    const scan = emptyScan({ needs_po: [{ number: 44, notify: true, line: 'Cần anh quyết: #44 chọn màu' }, { number: 45, notify: false, line: 'Cần anh quyết: #45' }] });
    const w = world({ scan, gates: [emptyGate([act(9, 'ask_po', { reason: 'PR #9 CẦN SỬA 3 lần', head: 'HEAD9' })])] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.po_lines).toEqual(['Cần anh quyết: #44 chọn màu', 'Cần anh quyết: PR #9 CẦN SỬA 3 lần (PM trực dừng duyệt PR này tới khi PO trả lời bằng /review)']);
    expect(out.report).toBe(out.po_lines.join('\n'));
    expect(w.calls).toContainEqual(['marker', 9, '<!-- pm-ask-po sha=HEAD9 -->']);
  });
  it('hết Issue chưa nhận trong sprint (assign_work) → "Cần anh: hết việc trong sprint" (nhịp :15), PM không tự nghĩ việc', async () => {
    const out = await runTick({ now: AT_15, deps: world({ scan: emptyScan({ assign_work: true }) }).deps });
    expect(out.po_lines).toContain('Cần anh: hết việc trong sprint');
    expect(out.sessions_to_open).toEqual([]);
  });
  it('archive: trả danh sách phiên cần archive và đã ghi sổ #47 một lần', async () => {
    const scan = emptyScan({ archive: [{ issue: 12, session: 'session_X', pr: '#30 (merged)' }] });
    const w = world({ scan });
    const out = await runTick({ now: AT_45, deps: w.deps });
    // Dòng sổ chỉ xóa SAU khi archive_session thành công (confirm); phiên còn chạy thì nhịp sau scan đưa lại.
    expect(out.archive).toEqual([{ issue: 12, session: 'session_X', pr: '#30 (merged)', confirm: 'node scripts/pm-registry.mjs archive --issue 12 --pr "#30 (merged)"' }]);
    expect(w.names().filter((n) => n === 'applyScan')).toHaveLength(1);
  });
  it('archive: gồm phiên review/mốc sprint đã xong (kèm confirm)', async () => {
    const fin = [{ session: 'session_R', reason: 'review PR #7 xong', confirm: 'node scripts/pm-opened.mjs archived --session session_R' }];
    const out = await runTick({ now: AT_45, deps: world({ finished: fin }).deps });
    expect(out.archive).toEqual(fin);
  });
});

describe('runTick: phát hiện bảo mật', () => {
  it('ask_po do bảo mật → po_lines "Cần anh quyết: PR #N phát hiện bảo mật" và dấu pm-ask-po', async () => {
    const w = world({ gates: [emptyGate([act(11, 'ask_po', { reason: 'PR #11 phát hiện bảo mật (verdict của người duyệt)', head: 'H11' })])] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.po_lines.join('\n')).toMatch(/Cần anh quyết: PR #11 phát hiện bảo mật/);
    expect(w.calls).toContainEqual(['marker', 11, '<!-- pm-ask-po sha=H11 -->']);
  });
});

describe('runTick: nhắc hạn mỗi giờ, tổng kết một lần mỗi ngày', () => {
  it('nhắc hạn chỉ ở nhịp phút < 30', async () => {
    const a = world(); await runTick({ now: AT_15, deps: a.deps });
    const b = world(); await runTick({ now: AT_45, deps: b.deps });
    expect(a.names()).toContain('deadlines');
    expect(b.names()).not.toContain('deadlines');
  });
  it('trễ hạn quá 1 giờ → dòng "Cần anh" trong báo cáo', async () => {
    const w = world({ deadlines: { ok: true, ops: [], po_lines: ['Cần anh: #42 UI quà quá hạn 1 giờ 5 phút (người làm: Lucat)'] } });
    const out = await runTick({ now: AT_15, deps: w.deps });
    expect(out.po_lines).toContain('Cần anh: #42 UI quà quá hạn 1 giờ 5 phút (người làm: Lucat)');
  });
  it('PR cổng không tự xử lý ("PM xem tay" / "PM kiểm tay" / PM xử lý) → nhắn PM chat mỗi nhịp :15; PR chờ thường thì không nhắn (#374 nằm im 10 giờ)', async () => {
    // Lý do lấy từ decideGate thật: đổi câu chữ trong gate.mjs mà quên tick.mjs thì test này đỏ.
    const base = { author: 'Lycat0202', headRef: 'lycat0202/1-x', headSha: 'h1', draft: false, mergeableState: 'clean', files: ['src/game/x.ts'], comments: [], reviews: [], labels: [] };
    const trusted = { user: { login: 'Shine201194' }, author_association: 'OWNER', created_at: '2026-12-21T00:00:00Z', body: '<!-- nudge-protected sha=h1 -->' };
    const waiting = [
      { ...base, number: 374, filesIncomplete: true },
      { ...base, number: 375, files: ['package-lock.json'] },
      { ...base, number: 376, files: ['.github/workflows/ci.yml'], comments: [trusted] },
      { ...base, number: 377, draft: true },
    ].map((p) => {
      const d = decideGate(p, { mainSha: 'm1', now: AT_15 });
      expect(d.action).toBe('wait');
      return { pr: p.number, reason: d.reason };
    });
    waiting.push({ pr: 378, reason: 'test đỏ trên (head, main) hiện tại: tác giả sửa rồi push (hoặc PM chạy lại --test)' });
    const g = { ...emptyGate(), waiting };
    const a = await runTick({ now: AT_15, deps: world({ gates: [g] }).deps });
    const b = await runTick({ now: AT_45, deps: world({ gates: [g] }).deps });
    expect(a.pm_chat_lines).toEqual(waiting.slice(0, 3).map((w) => `PR #${w.pr} cần PM chat xử lý tay, cổng tự động không chạy: ${w.reason}`));
    expect(a.po_lines.join()).not.toMatch(/#37[4-8]/);
    expect(b.pm_chat_lines).toEqual([]);
  });
  it('PR của PM conflict mà phiên gỡ chưa xong sau 2 giờ → nhắn PM chat (pm_chat_lines), không báo PO; đang gỡ thì không nhắn', async () => {
    const g = { ...emptyGate(), waiting: [{ pr: 90, reason: 'conflict với main: PR của PM, phiên gỡ chưa xong sau 2 giờ' }, { pr: 92, reason: 'conflict với main: PR của PM, đã mở phiên gỡ' }, { pr: 91, reason: 'draft' }] };
    const a = await runTick({ now: AT_15, deps: world({ gates: [g] }).deps });
    const b = await runTick({ now: AT_45, deps: world({ gates: [g] }).deps });
    expect(a.po_lines).toEqual([]);
    expect(a.pm_chat_lines).toEqual(['PR #90 của PM vẫn conflict với main sau 2 giờ (phiên gỡ Sonnet không xong): gỡ conflict theo docs/PM.md mục Sự cố và thay phiên']);
    expect(b.pm_chat_lines).toEqual([]);
  });
  it('resolve_conflict → mở phiên Sonnet gỡ conflict, confirm đăng dấu', async () => {
    const out = await runTick({ now: AT_45, deps: world({ gates: [emptyGate([act(116, 'resolve_conflict', { author: 'Shine201194', head: 'abc1' })])] }).deps });
    expect(out.sessions_to_open).toEqual([{
      type: 'conflict', pr: 116, head: 'abc1', model: 'sonnet', title: 'PM PR #116: gỡ conflict', prompt: 'conflict',
      confirm: 'node scripts/pm-opened.mjs conflict --pr 116 --head abc1 --session <SESSION_ID>',
    }]);
  });
  it('nudge.sh lỗi → "Lỗi hệ thống: nhắc dev"', async () => {
    const w = world({ deadlines: { ok: false, ops: [], po_lines: [], errors: [], nudge: { ok: false, tail: ['gh: HTTP 502'] } } });
    const out = await runTick({ now: AT_15, deps: w.deps });
    expect(out.po_lines).toEqual(['Lỗi hệ thống: nhắc dev (nudge.sh): gh: HTTP 502']);
  });
  it('nhắc hạn ghi lỗi một Issue → vẫn có dòng "Cần anh" và dòng "Lỗi hệ thống"', async () => {
    const w = world({ deadlines: { ok: false, ops: [], po_lines: ['Cần anh: #5 X quá hạn 1 giờ'], errors: ['#5: HTTP 502'] } });
    const out = await runTick({ now: AT_15, deps: w.deps });
    expect(out.po_lines).toEqual(['Cần anh: #5 X quá hạn 1 giờ', 'Lỗi hệ thống: nhắc hạn #5: HTTP 502']);
  });
  it('tổng kết ngày: chạy ở tick đầu tiên của ngày mới (VN), đăng dấu, và có trong báo cáo', async () => {
    const w = world({ daily: { done: false, lines: ['📅 Tổng kết ngày 02/12/2026', '✅ PR đã merge: 3'] } });
    const out = await runTick({ now: AFTER_MIDNIGHT, deps: w.deps });
    expect(w.calls).toContainEqual(['dailyDone', '2026-12-03']);
    expect(w.calls).toContainEqual(['markDaily', '2026-12-03']);
    expect(out.report).toContain('📅 Tổng kết ngày 02/12/2026');
  });
  it('đã tổng kết hôm nay → không chạy lại (kể cả nhịp sau)', async () => {
    const w = world({ daily: { done: true, lines: ['x'] } });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(w.names()).not.toContain('daily');
    expect(w.names()).not.toContain('markDaily');
    expect(out.report).toBe('');
  });
  it('tổng kết lỗi → "Lỗi hệ thống", không đăng dấu (lần sau thử lại)', async () => {
    const w = world({ daily: { done: false, lines: [] }, fail: { daily: 'thiếu SPRINTS.md' } });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.po_lines).toContain('Lỗi hệ thống: tổng kết ngày: thiếu SPRINTS.md');
    expect(w.names()).not.toContain('markDaily');
  });
});

describe('runTick: archive phiên PM chat cũ', () => {
  it('mỗi phiên trong scan.fixed_archive thành một mục archive có confirm archived-fixed', async () => {
    const w = world({ scan: emptyScan({ fixed_archive: [{ role: 'pm-chat', session: 'session_01FAKEOLD' }] }) });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.archive).toContainEqual({
      type: 'fixed', role: 'pm-chat', session: 'session_01FAKEOLD',
      confirm: 'node scripts/pm-registry.mjs archived-fixed --session session_01FAKEOLD',
    });
  });
  it('scan cũ không có fixed_archive: không lỗi', async () => {
    const out = await runTick({ now: AT_45, deps: world().deps });
    expect(out.archive).toEqual([]);
  });
});

describe('runTick: chuyển verdict FAIL vào phiên đang làm (PO 04/12)', () => {
  const H = 'c'.repeat(40);
  it('session_messages: một mục mỗi PR, có nội dung và lệnh confirm đăng dấu đã nhắn', async () => {
    const w = world({ relays: [{ pr: 139, head: H, session: 'session_01FAKEWORK', url: 'https://github.com/x/y/pull/139#c1' }] });
    const out = await runTick({ now: AT_45, deps: w.deps });
    expect(out.session_messages).toHaveLength(1);
    const m = out.session_messages[0];
    expect(m).toMatchObject({ session: 'session_01FAKEWORK', pr: 139 });
    expect(m.message).toContain('PR #139');
    expect(m.message).toContain(H.slice(0, 7));
    expect(m.message).toContain('https://github.com/x/y/pull/139#c1');
    expect(m.confirm).toBe(`node scripts/pm-opened.mjs relayed --pr 139 --head ${H} --session session_01FAKEWORK`);
  });
  it('không có verdict FAIL thì session_messages rỗng; lỗi đọc thì báo Lỗi hệ thống, không dừng nhịp', async () => {
    expect((await runTick({ now: AT_45, deps: world().deps })).session_messages).toEqual([]);
    const out = await runTick({ now: AT_45, deps: world({ fail: { failRelays: 'hỏng' } }).deps });
    expect(out.session_messages).toEqual([]);
    expect(out.report).toContain('Lỗi hệ thống: tìm verdict FAIL cần chuyển vào phiên: hỏng');
  });
});

describe('runTick: chuyển "Lỗi hệ thống" / "Cần anh quyết" sang PM chat (PO 04/12: PO vắng thì PM chat tự sửa)', () => {
  const escalating = () => world({
    gates: [emptyGate([act(70, 'ask_po', { head: 'h70', reason: 'PR #70 của PM CẦN SỬA lần 3' })])],
    fail: { applyScan: 'GitHub 502' },
    daily: { done: false, lines: ['📅 Tổng kết ngày'] },
  });
  it('nhịp :15: mỗi dòng Lỗi hệ thống / Cần anh quyết vào pm_chat_lines (vẫn giữ trong báo cáo PO)', async () => {
    const out = await runTick({ now: AT_15, deps: escalating().deps });
    expect(out.pm_chat_lines).toEqual([
      'PM trực chuyển: Lỗi hệ thống: ghi sổ #47: GitHub 502',
      'PM trực chuyển: Cần anh quyết: PR #70 của PM CẦN SỬA lần 3 (PM trực dừng duyệt PR này tới khi PO trả lời bằng /review)',
    ]);
    expect(out.po_lines).toContain('Lỗi hệ thống: ghi sổ #47: GitHub 502');
  });
  it('nhịp :45: không chuyển (tối đa mỗi giờ một lần, lỗi kéo dài sẽ lặp lại ở :15)', async () => {
    const out = await runTick({ now: AT_45, deps: escalating().deps });
    expect(out.pm_chat_lines).toEqual([]);
  });
  it('dòng khác (tổng kết ngày, quá hạn) không chuyển', async () => {
    const w = world({ daily: { done: false, lines: ['📅 Tổng kết ngày'] }, deadlines: { ok: true, ops: [], po_lines: ['Cần anh: #5 quá hạn 2 giờ'] } });
    const out = await runTick({ now: AT_15, deps: w.deps });
    expect(out.pm_chat_lines).toEqual([]);
  });
});

describe('runTick: đánh thức phiên kẹt sau khi hết hạn mức (PO 09/12)', () => {
  const wake = [{ session: 'session_A', label: 'PM #40', woken: 0 }, { session: 'session_B', label: 'Mốc sprint S4', woken: 2 }];
  it('nhịp :15: wake_check cho mỗi phiên đang mở; quá 2 lần nhắn thì exhausted', async () => {
    const out = await runTick({ now: AT_15, deps: world({ wake }).deps });
    expect(out.wake_check).toEqual([
      expect.objectContaining({ session: 'session_A', label: 'PM #40', exhausted: false, confirm: 'node scripts/pm-opened.mjs woke --session session_A', message: expect.stringMatching(/làm tiếp/) }),
      expect.objectContaining({ session: 'session_B', exhausted: true }),
    ]);
  });
  it('nhịp :45 không kiểm; lỗi đọc danh sách thì báo Lỗi hệ thống, không dừng nhịp', async () => {
    expect((await runTick({ now: AT_45, deps: world({ wake }).deps })).wake_check).toEqual([]);
    const out = await runTick({ now: AT_15, deps: world({ wake, fail: { wakeCandidates: 'HTTP 500' } }).deps });
    expect(out.wake_check).toEqual([]);
    expect(out.report).toMatch(/Lỗi hệ thống: đọc phiên cần kiểm kẹt: HTTP 500/);
  });
});
