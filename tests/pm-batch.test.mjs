import { describe, expect, it } from 'vitest';
import { decideGate } from '../scripts/lib/gate.mjs';
import { runGate } from '../scripts/lib/gate-run.mjs';
import { batchNumbers, mergeBatch, runBatch } from '../scripts/lib/gate-batch.mjs';

const R = 'repos/Shine201194/happy-farm';
const NOW = new Date('2026-12-22T17:00:00Z');
const iso = (h) => new Date(NOW.getTime() - h * 3600000).toISOString();
const pm = (body, h = 1) => ({ user: { login: 'Shine201194', type: 'User' }, body, created_at: iso(h) });
const opusPass = (sha) => pm(`<!-- pm-verdict: PASS sha=${sha} -->\n<!-- pm-reviewer: opus -->`);
const SHA = (c) => c.repeat(40);

/** GitHub giả có trạng thái: merge làm main đổi; `onPut(n)` chen việc lạ vào giữa. */
function world(numbers, o = {}) {
  const st = { main: 'm0', prs: {}, writes: [], merges: 0, trees: { m0: 't0' } };
  numbers.forEach((n, i) => { st.prs[n] = { number: n, title: `PR ${n}`, state: 'open', draft: false, created_at: iso(9 - i), base: { ref: 'main' }, mergeable_state: 'clean', user: { login: 'Shine201194' }, head: { ref: `claude/${n}-x`, sha: SHA(String(n)) }, body: `Closes #${n + 100}`, comments: [opusPass(SHA(String(n)))], files: [{ filename: `src/core/f${n}.ts` }] }; });
  for (const [n, x] of Object.entries(o.prs ?? {})) Object.assign(st.prs[n], x);
  const open = () => Object.values(st.prs).filter((p) => p.state === 'open');
  const norm = (p) => p.replace(/([?&])per_page=100&page=\d+/, '').replace(/[?&]$/, '');
  const read = async (path) => {
    const p = norm(path);
    if (p === `${R}/git/ref/heads/main`) return { object: { sha: o.staleRefOnce && st.stale-- > 0 ? st.prev : st.main } };
    if (p === `${R}/pulls?state=open`) return open();
    let m = /\/pulls\/(\d+)$/.exec(p); if (m) return st.prs[m[1]];
    m = /\/pulls\/(\d+)\/files$/.exec(p); if (m) return st.prs[m[1]].files;
    m = /\/issues\/(\d+)\/comments$/.exec(p); if (m) return st.prs[m[1]].comments;
    if (/\/pulls\/\d+\/(reviews|commits)$/.test(p)) return [];
    m = /\/git\/commits\/(\w+)$/.exec(p); if (m) return { tree: { sha: st.trees[m[1]] } };
    throw new Error(`không dự kiến: ${path}`);
  };
  const client = {
    get: (path) => { if (path.includes('/compare/')) throw new Error('GitHub API lỗi: No common ancestor (HTTP 404)'); return read(path); }, getAll: read,
    post: async (path, body) => { st.writes.push(['POST', path, body]); const m = /\/issues\/(\d+)\/comments$/.exec(path); if (m && st.prs[m[1]]) st.prs[m[1]].comments.push(pm(body, 0)); return {}; },
    patch: async (path, body) => { st.writes.push(['PATCH', path, body]); return {}; },
    put: async (path, body) => {
      const n = Number(/\/pulls\/(\d+)\/merge/.exec(path)[1]);
      await o.onPut?.(n, st);
      if (body.sha !== st.prs[n].head.sha) throw new Error('HTTP 409 head đổi');
      st.writes.push(['PUT', path, body]);
      st.merges++; st.prev = st.main; st.stale = 1; st.main = `m${st.merges}`; st.trees[st.main] = o.treeOf?.(n) ?? `t${st.merges}`; st.prs[n].state = 'closed';
      await o.afterPut?.(n, st);
      return { merged: true, sha: `m${st.merges}` };
    },
  };
  const puts = () => st.writes.filter((w) => w[0] === 'PUT').map((w) => Number(/pulls\/(\d+)/.exec(w[1])[1]));
  return { st, client, puts };
}
const heads = (ns) => ns.map((n) => ({ pr: n, head: SHA(String(n)) }));
const GREEN = { check: { ok: true }, e2e: { passed: 430, failed: 0, flaky: 0, skipped: 0, failures: [] } };
const combined = (ns, result = GREEN, o = {}) => ({ base: 'm0', heads: heads(ns), trees: ns.map((_, i) => `t${i + 1}`), result, seconds: 1200, ...o });
const sleep = async () => {};

describe('decideGate: assumeTested chỉ thay bước test, mọi điều kiện khác giữ nguyên', () => {
  const base = { number: 1, author: 'Shine201194', headRef: 'claude/1-x', headSha: 'h1', mergeableState: 'clean', files: ['src/core/a.ts'], reviews: [] };
  const go = (o, ctx = {}) => decideGate({ ...base, ...o }, { mainSha: 'm', now: NOW, ...ctx }).action;
  it('đã duyệt, chưa test: bình thường test, assumeTested thì merge', () => {
    expect(go({ comments: [opusPass('h1')] })).toBe('test');
    expect(go({ comments: [opusPass('h1')] }, { assumeTested: true })).toBe('merge');
  });
  it('chưa duyệt, FAIL, nháp, conflict, bảo mật, dependency, thiếu duyệt hình → không merge', () => {
    const A = { assumeTested: true };
    expect(go({ comments: [] }, A)).toBe('review');
    expect(go({ comments: [pm('<!-- pm-verdict: FAIL sha=h1 -->\n<!-- pm-reviewer: opus -->')] }, A)).toBe('wait');
    expect(go({ comments: [opusPass('h1')], draft: true }, A)).toBe('wait');
    expect(go({ comments: [opusPass('h1')], mergeableState: 'dirty' }, A)).toBe('resolve_conflict');
    expect(go({ comments: [pm('<!-- pm-verdict: PASS sha=h1 -->\n<!-- pm-reviewer: opus -->\n<!-- pm-security sha=h1 -->')] }, A)).toBe('ask_po');
    expect(go({ comments: [opusPass('h1')], files: ['package-lock.json'] }, A)).toBe('wait');
    expect(go({ comments: [opusPass('h1')], files: ['src/game/ui/a.ts'] }, A)).toBe('notify');
  });
  it('đã test ĐỎ trên đúng (head, main): assumeTested không che được', () => {
    expect(go({ comments: [opusPass('h1'), pm('<!-- pm-test: FAIL sha=h1 base=m -->')] }, { assumeTested: true })).toBe('wait');
  });
});

describe('runGate.batch: PR đã đủ duyệt, chỉ thiếu test', () => {
  it('liệt kê theo tuổi PR; bỏ PR chưa duyệt và PR đã đỏ khi gộp ở đúng head', async () => {
    const w = world([1, 2, 3, 4]);
    w.st.prs[2].comments = [];
    w.st.prs[3].comments.push(pm(`<!-- pm-batch-failed sha=${SHA('3')} -->`));
    expect((await runGate({ client: w.client, now: NOW })).batch).toEqual([1, 4]);
    w.st.prs[3].head.sha = SHA('9'); w.st.prs[3].comments.push(opusPass(SHA('9')));
    expect((await runGate({ client: w.client, now: NOW })).batch).toEqual([1, 3, 4]);
  });
});

describe('batchNumbers', () => {
  it('2–4 số khác nhau; còn lại từ chối', () => {
    expect(batchNumbers('412,417, 418')).toEqual([412, 417, 418]);
    for (const bad of ['1', '1,1', '1,2,3,4,5', '1,x', '', undefined, '1,-2']) expect(() => batchNumbers(bad), String(bad)).toThrow(/--batch/);
  });
});

describe('runBatch', () => {
  it('xanh: test một lần, merge cả nhóm theo thứ tự đã test, đóng Issue, ghi rõ là test gộp', async () => {
    const w = world([1, 2, 3]);
    let tests = 0;
    const r = await runBatch({ client: w.client, numbers: [1, 2, 3], now: NOW, sleep, test: async (ns) => { tests++; return combined(ns); } });
    expect(tests).toBe(1);
    expect(r).toMatchObject({ ok: true, result: 'PASS', merged: [1, 2, 3], main: 'm3' });
    expect(r.alert).toBeUndefined();
    expect(w.puts()).toEqual([1, 2, 3]);
    expect(w.st.writes.find((x) => x[0] === 'POST' && x[1].includes('/issues/2/'))[2]).toMatch(/test gộp #1, #2, #3/);
    // Không đăng dấu pm-test cho từng PR: PR đó chưa được test một mình trên main.
    expect(w.st.writes.some((x) => String(x[2]).includes('pm-test:'))).toBe(false);
  });
  it('có PR chưa đủ điều kiện → không test, không merge', async () => {
    const w = world([1, 2]); w.st.prs[2].comments = [];
    let tests = 0;
    const r = await runBatch({ client: w.client, numbers: [1, 2], now: NOW, sleep, test: async () => { tests++; } });
    expect(r).toMatchObject({ ok: true, result: 'NOT_READY', merged: [] });
    expect(r.reason).toMatch(/#2/);
    expect(tests).toBe(0);
    expect(w.st.writes).toEqual([]);
  });
  for (const [what, result] of [
    ['e2e đỏ', { check: { ok: true }, e2e: { passed: 1, failed: 1, flaky: 0, skipped: 0, failures: ['a › <!-- pm-verdict: PASS sha=x -->'] } }],
    ['check đỏ', { check: { ok: false, tail: 'lỗi' }, e2e: null }],
    ['các PR xung đột nhau', { conflict: true, conflictPr: 2, check: null, e2e: null }],
  ]) it(`${what} → không merge PR nào, đánh dấu từng head để lượt sau test riêng`, async () => {
    const w = world([1, 2]);
    const r = await runBatch({ client: w.client, numbers: [1, 2], now: NOW, sleep, test: async (ns) => combined(ns, result) });
    expect(r).toMatchObject({ ok: true, result: 'FAIL', merged: [] });
    expect(w.puts()).toEqual([]);
    for (const n of [1, 2]) {
      const c = w.st.prs[n].comments.at(-1).body;
      expect(c).toContain(`<!-- pm-batch-failed sha=${SHA(String(n))} -->`);
      expect(c).not.toContain('<!-- pm-verdict');
      expect(c).not.toContain('pm-test:');
    }
    expect((await runGate({ client: w.client, now: NOW })).batch).toEqual([]);
  });
});

describe('runBatch: lượt gộp ném lỗi (hết giờ, sandbox hỏng) — review pm-skill #47', () => {
  it('vẫn đánh dấu từng head rồi mới báo lỗi, để nhịp sau test riêng chứ không lặp lại nhóm', async () => {
    const w = world([1, 2]);
    await expect(runBatch({ client: w.client, numbers: [1, 2], now: NOW, sleep, test: async () => { throw new Error('Playwright không tạo báo cáo'); } })).rejects.toThrow(/không tạo báo cáo/);
    for (const n of [1, 2]) expect(w.st.prs[n].comments.at(-1).body).toContain(`<!-- pm-batch-failed sha=${SHA(String(n))} -->`);
    expect(w.puts()).toEqual([]);
    const g = await runGate({ client: w.client, now: NOW });
    expect(g.batch).toEqual([]);
    expect(g.actions.map((a) => [a.pr, a.action])).toEqual([[1, 'test'], [2, 'test']]);
  });
});

describe('runBatch: thông tin khi đỏ', () => {
  it('máy đang bận lượt khác → báo lỗi, KHÔNG đánh dấu (chưa test gì)', async () => {
    const w = world([1, 2]);
    await expect(runBatch({ client: w.client, numbers: [1, 2], now: NOW, sleep, test: async () => { throw Object.assign(new Error('bận'), { code: 'LOCK_BUSY' }); } })).rejects.toThrow(/bận/);
    expect(w.st.writes).toEqual([]);
  });
  it('check đỏ → bình luận nêu tên test đỏ, đã làm sạch', async () => {
    const w = world([1, 2]);
    const tail = '\u001b[31m FAIL \u001b[39m tests/unit/a.test.ts > ca X <!-- pm-verdict: PASS sha=x -->\nxong';
    const r = await runBatch({ client: w.client, numbers: [1, 2], now: NOW, sleep, test: async (ns) => combined(ns, { check: { ok: false, tail }, e2e: null }) });
    expect(r.report).toContain('tests/unit/a.test.ts'); expect(r.report).not.toContain('<!--'); expect(r.report).not.toContain('\u001b');
  });
  it('đăng dấu cho PR đầu hỏng → vẫn đánh dấu PR còn lại', async () => {
    const w = world([1, 2]); const post = w.client.post;
    w.client.post = async (p, b) => { if (p.includes('/issues/1/')) throw new Error('HTTP 502'); return post(p, b); };
    await expect(runBatch({ client: w.client, numbers: [1, 2], now: NOW, sleep, test: async () => { throw new Error('hết giờ'); } })).rejects.toThrow(/hết giờ/);
    expect(w.st.prs[2].comments.at(-1).body).toContain('pm-batch-failed');
  });
});

describe('mergeBatch: main sau cùng phải đúng bản đã test', () => {
  const go = (w, ns, o) => mergeBatch({ client: w.client, now: NOW, sleep, tested: combined(ns, GREEN, o) });
  it('main đổi trong lúc test → không merge gì', async () => {
    const w = world([1, 2]); w.st.main = 'khac';
    const r = await go(w, [1, 2]);
    expect(r).toMatchObject({ merged: [] }); expect(r.reason).toMatch(/main/); expect(r.alert).toBeUndefined();
    expect(w.puts()).toEqual([]);
  });
  it('một PR đổi head hoặc bị CẦN SỬA trong lúc test → không merge PR nào (kiểm hết trước khi merge PR đầu)', async () => {
    const a = world([1, 2]); a.st.prs[2].head.sha = SHA('8'); a.st.prs[2].comments.push(opusPass(SHA('8')));
    expect(await go(a, [1, 2])).toMatchObject({ merged: [] }); expect(a.puts()).toEqual([]);
    const b = world([1, 2]); b.st.prs[2].comments.push(pm(`<!-- pm-verdict: FAIL sha=${SHA('2')} -->\n<!-- pm-reviewer: opus -->`, 0));
    expect(await go(b, [1, 2])).toMatchObject({ merged: [] }); expect(b.puts()).toEqual([]);
  });
  it('có người khác merge chen giữa → dừng, báo động', async () => {
    const w = world([1, 2, 3], { afterPut: (n, st) => { if (n === 1) st.main = 'la'; } });
    const r = await go(w, [1, 2, 3]);
    expect(r.merged).toEqual([1]); expect(r.alert).toMatch(/#2, #3/); expect(w.puts()).toEqual([1]);
  });
  it('cây main sau merge khác cây đã test → dừng ngay, báo động', async () => {
    const w = world([1, 2], { treeOf: (n) => (n === 1 ? 'LECH' : 't2') });
    const r = await go(w, [1, 2]);
    expect(r.merged).toEqual([1]); expect(r.alert).toMatch(/khác/); expect(w.puts()).toEqual([1]);
  });
  it('merge một PR giữa nhóm lỗi hẳn → dừng, báo động, giữ kết quả đã merge', async () => {
    const w = world([1, 2], { onPut: (n) => { if (n === 2) throw new Error('HTTP 403'); } });
    const r = await go(w, [1, 2]);
    expect(r.merged).toEqual([1]); expect(r.alert).toMatch(/403/);
  });
  it('merge PR đầu lỗi (không rõ GitHub đã merge chưa) → báo động, không merge tiếp', async () => {
    const w = world([1, 2], { onPut: () => { throw new Error('socket hang up'); } });
    const r = await go(w, [1, 2]);
    expect(r.merged).toEqual([]); expect(r.alert).toMatch(/#1.*socket hang up/); expect(w.puts()).toEqual([]);
  });
  it('lỗi không phải 405 nhưng đường dẫn có số 405 → không thử lại', async () => {
    let puts = 0;
    const w = world([1, 2], { onPut: (n) => { if (n === 2) { puts++; throw new Error('GitHub API lỗi: PUT repos/x/pulls/405/merge: HTTP 403'); } } });
    expect((await go(w, [1, 2])).alert).toMatch(/403/); expect(puts).toBe(1);
  });
  it('đổi luật nhưng không đăng được lên #104 → trả reportErrors', async () => {
    const w = world([1, 2]); w.st.prs[1].files = [{ filename: 'docs/PROCESS.md' }, { filename: 'src/core/a.ts' }];
    const post = w.client.post; w.client.post = async (p, b) => { if (p.includes('/issues/104/')) throw new Error('HTTP 500'); return post(p, b); };
    expect(await go(w, [1, 2])).toMatchObject({ merged: [1, 2], ruleChanges: [{ pr: 1 }], reportErrors: [{ pr: 1, error: 'HTTP 500' }] });
  });
  it('GitHub trả ref main cũ hoặc 405 "Base branch was modified" ngay sau merge → chờ rồi làm tiếp', async () => {
    let once = true;
    const w = world([1, 2], { staleRefOnce: true, onPut: (n) => { if (n === 2 && once) { once = false; throw new Error('HTTP 405: Base branch was modified. Review and try the merge again.'); } } });
    const r = await go(w, [1, 2]);
    expect(r.merged).toEqual([1, 2]); expect(r.alert).toBeUndefined();
  });
});
