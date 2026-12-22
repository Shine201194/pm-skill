import { describe, expect, it } from 'vitest';
import { realDeps, REGISTRY_WINDOW_DAYS, SPRINT_DISPATCH_HOURS } from '../scripts/lib/tick-deps.mjs';

const R = 'repos/Shine201194/happy-farm';
const NOW = new Date('2026-12-03T05:00:00Z');
const iso = (h) => new Date(NOW.getTime() - h * 3600000).toISOString();
const cm = (login, body, h) => ({ user: { login }, body, created_at: iso(h) });

function fake(comments47 = [], { prs = {}, prComments = {} } = {}) {
  const writes = [];
  const client = {
    getAll: async (path) => {
      if (path.startsWith(`${R}/issues/47/comments`)) return comments47;
      const m = /issues\/(\d+)\/comments/.exec(path);
      if (m && prComments[m[1]]) return prComments[m[1]];
      throw new Error(`không dự kiến: ${path}`);
    },
    post: async (path, body) => { writes.push([path, body]); return {}; },
    get: async (path) => { const m = /pulls\/(\d+)$/.exec(path); if (m && prs[m[1]]) return prs[m[1]]; throw new Error(`không dự kiến: ${path}`); },
  };
  return { client, writes };
}
const deps = (f, mods = {}, fileExists = () => false) => realDeps({ client: f.client, now: NOW, repoDir: '/x/', mods, fileExists });

describe('realDeps: dấu trạng thái trên #47', () => {
  it('dailyDone chỉ tin dấu do tài khoản PM đăng đúng ngày', async () => {
    const f = fake([cm('Shine201194', 'x\n<!-- pm-daily date=2026-12-03 -->', 1), cm('Lycat0202', '<!-- pm-daily date=2026-12-04 -->', 1)]);
    expect(await deps(f).dailyDone('2026-12-03')).toBe(true);
    expect(await deps(f).dailyDone('2026-12-04')).toBe(false);
  });
  it('markDaily đăng dấu lên #47', async () => {
    const f = fake();
    await deps(f).markDaily('2026-12-03');
    expect(f.writes).toEqual([[`${R}/issues/47/comments`, expect.stringContaining('<!-- pm-daily date=2026-12-03 -->')]]);
  });
  it('sprintDispatched: còn hiệu lực trong 6 giờ, quá hạn thì giao lại, dấu của dev không tính', async () => {
    const fresh = fake([cm('Shine201194', '<!-- pm-session-open sprint S1 session=session_A -->', SPRINT_DISPATCH_HOURS - 1)]);
    const stale = fake([cm('Shine201194', '<!-- pm-session-open sprint S1 session=session_A -->', SPRINT_DISPATCH_HOURS + 1)]);
    const byDev = fake([cm('luthecat0202', '<!-- pm-session-open sprint S1 session=session_A -->', 1)]);
    expect(await deps(fresh).sprintDispatched('S1')).toBe(true);
    expect(await deps(fresh).sprintDispatched('S2')).toBe(false);
    expect(await deps(stale).sprintDispatched('S1')).toBe(false);
    expect(await deps(byDev).sprintDispatched('S1')).toBe(false);
  });
  it('applyScan gọi pm-registry apply-scan, scan đưa qua stdin giả', async () => {
    const f = fake();
    let seen;
    const runRegistry = async (argv, o) => { seen = { argv, input: JSON.parse(await o.readInput()) }; return { ok: true }; };
    await deps(f, { runRegistry }).applyScan({ scanned_at: 'T', archive: [] });
    expect(seen).toEqual({ argv: ['apply-scan', '--file', '-'], input: { scanned_at: 'T', archive: [] } });
  });
  it('finishedSessions: review có verdict cho đúng head hoặc PR đóng; mốc sprint có docs/reviews; bỏ phiên đã archived', async () => {
    const f = fake([
      cm('Shine201194', '<!-- pm-session-open review pr=7 sha=aa7 session=session_A -->', 2),
      cm('Shine201194', '<!-- pm-session-open review pr=8 sha=aa8 session=session_B -->', 2),
      cm('Shine201194', '<!-- pm-session-open review pr=9 sha=aa9 session=session_C -->', 2),
      cm('Shine201194', '<!-- pm-session-open sprint S1 session=session_D -->', 2),
      cm('Shine201194', '<!-- pm-archived session=session_C -->', 1),
    ], {
      prs: { 7: { state: 'open' }, 8: { state: 'closed' }, 9: { state: 'closed' } },
      prComments: { 7: [cm('Shine201194', 'ĐẠT\n\n<!-- pm-verdict: PASS sha=aa7 -->\n<!-- pm-reviewer: opus -->', 1)] },
    });
    const out = await deps(f, {}, (p) => p === '/x/docs/reviews/v0.2.md').finishedSessions();
    expect(out.map((x) => x.session)).toEqual(['session_A', 'session_B', 'session_D']);
  });
  it('#47 có hơn 1000 bình luận: chỉ đọc bình luận trong REGISTRY_WINDOW_DAYS ngày gần đây (since=), không mất dấu mới (review Opus pm-skill#1)', async () => {
    const paths = [];
    const old = Array.from({ length: 1000 }, (_, i) => cm('Shine201194', `cũ ${i}`, 24 * 30));
    const fresh = [cm('Shine201194', '<!-- pm-daily date=2026-12-03 -->', 1), cm('Shine201194', '<!-- pm-session-open sprint S1 session=session_A -->', 1)];
    const client = {
      getAll: async (path) => {
        paths.push(path);
        const m = /since=([^&]+)/.exec(path);
        const all = [...old, ...fresh];
        return m ? all.filter((c) => c.created_at >= decodeURIComponent(m[1])) : all.slice(0, 1000); // không since: GitHub cắt còn 1000 cũ nhất
      },
      post: async () => ({}),
      get: async () => { throw new Error('không dự kiến'); },
    };
    const d = realDeps({ client, now: NOW, repoDir: '/x/', mods: {}, fileExists: () => false });
    expect(await d.dailyDone('2026-12-03')).toBe(true);
    expect(await d.sprintDispatched('S1')).toBe(true);
    expect(paths[0]).toContain(`since=${encodeURIComponent(new Date(NOW.getTime() - REGISTRY_WINDOW_DAYS * 86400000).toISOString())}`);
  });
  it('finishedSessions: phiên gỡ conflict xong khi PR đổi head hoặc đã đóng; head còn nguyên thì chưa', async () => {
    const f = fake([
      cm('Shine201194', '<!-- pm-session-open conflict pr=20 sha=cc0 session=session_K -->', 2),
      cm('Shine201194', '<!-- pm-session-open conflict pr=21 sha=cc1 session=session_L -->', 2),
      cm('Shine201194', '<!-- pm-session-open conflict pr=22 sha=cc2 session=session_M -->', 2),
    ], { prs: { 20: { state: 'open', head: { sha: 'dd0' } }, 21: { state: 'open', head: { sha: 'cc1' } }, 22: { state: 'closed', head: { sha: 'cc2' } } } });
    expect((await deps(f).finishedSessions()).map((x) => x.session)).toEqual(['session_K', 'session_M']);
  });
  it('finishedSessions: phiên xem hình xong khi có pm-precheck-done đúng head của PM, head đổi hoặc PR đóng', async () => {
    const o = (pr, s) => cm('Shine201194', `<!-- pm-session-open precheck pr=${pr} sha=aa1 session=session_${s} -->`, 2);
    const open = { state: 'open', head: { sha: 'aa1' } };
    const f = fake([o(1, 'A'), o(2, 'B'), o(3, 'C'), o(4, 'D'), o(5, 'E')], {
      prs: { 1: open, 2: open, 3: { state: 'open', head: { sha: 'bb2' } }, 4: { state: 'closed', head: { sha: 'aa1' } }, 5: open },
      prComments: { 1: [cm('Shine201194', 'ok\n<!-- pm-precheck-done sha=aa1 -->', 1)], 2: [cm('Lycat0202', '<!-- pm-precheck-done sha=aa1 -->', 1)], 5: [cm('Shine201194', '<!-- pm-precheck-done sha=cc3 -->', 1)] },
    });
    expect((await deps(f).finishedSessions()).map((x) => x.session)).toEqual(['session_A', 'session_C', 'session_D']);
  });
  it('finishedSessions: review có verdict cho head MỚI HƠN (dev push sau khi mở phiên) cũng là xong', async () => {
    const f = fake([cm('Shine201194', '<!-- pm-session-open review pr=7 sha=aa7 session=session_A -->', 2)], {
      prs: { 7: { state: 'open' } },
      prComments: { 7: [cm('Shine201194', 'ĐẠT\n\n<!-- pm-verdict: PASS sha=bb7 -->\n<!-- pm-reviewer: opus -->', 1)] },
    });
    expect((await deps(f).finishedSessions()).map((x) => x.session)).toEqual(['session_A']);
  });
});

describe('realDeps.failRelays: đọc sổ #47 + PR mở', () => {
  it('trả PR có verdict FAIL trên head, khớp phiên trong sổ', async () => {
    const { readFileSync } = await import('node:fs');
    const body = readFileSync(new URL('./fixtures/registry-47.md', import.meta.url), 'utf8');
    const { parseRegistry } = await import('../scripts/lib/registry-doc.mjs');
    const row = parseRegistry(body).rows[0];
    const H = 'd'.repeat(40);
    const pr = { number: 900, head: { sha: H, ref: 'claude/x' }, base: { ref: 'main' }, user: { login: 'Shine201194' }, body: `Closes #${row.issue}`, created_at: iso(2) };
    const client = {
      get: async (path) => {
        if (path === `${R}/issues/47`) return { body };
        if (path === `${R}/git/ref/heads/main`) return { object: { sha: 'e'.repeat(40) } };
        if (path === `${R}/pulls/900`) return pr;
        throw new Error(`không dự kiến: ${path}`);
      },
      getAll: async (path) => {
        if (path === `${R}/pulls?state=open`) return [pr];
        if (path.startsWith(`${R}/issues/900/comments`)) return [{ user: { login: 'Shine201194' }, created_at: iso(1), html_url: 'u1', body: `x\n\n<!-- pm-verdict: FAIL sha=${H} -->\n<!-- pm-reviewer: opus -->` }];
        if (path.startsWith(`${R}/pulls/900/`)) return [];
        throw new Error(`không dự kiến: ${path}`);
      },
    };
    const d = realDeps({ client, now: NOW, repoDir: '/x/', mods: {}, fileExists: () => false });
    expect(await d.failRelays()).toEqual([{ pr: 900, head: H, session: row.session, url: 'u1', kind: 'verdict' }]);
  });
});

describe('realDeps.wakeCandidates (PO 09/12)', () => {
  it('phiên việc trong sổ + mốc sprint/gỡ conflict chưa archive, kèm số lần đã nhắn; bỏ review và phiên đã archive', async () => {
    const { readFileSync } = await import('node:fs');
    const body = readFileSync(new URL('./fixtures/registry-47.md', import.meta.url), 'utf8');
    const { parseRegistry } = await import('../scripts/lib/registry-doc.mjs');
    const rows = parseRegistry(body).rows;
    const comments = [
      cm('Shine201194', '<!-- pm-session-open sprint S3 session=session_SPR -->', 3),
      cm('Shine201194', '<!-- pm-session-open sprint S4 session=session_OLD -->', 3),
      cm('Shine201194', '<!-- pm-archived session=session_OLD -->', 2),
      cm('Shine201194', '<!-- pm-session-open review pr=5 sha=abc session=session_REV -->', 2),
      cm('Shine201194', '<!-- pm-woke session=session_SPR -->', 1),
    ];
    const client = { get: async (p) => { if (p === `${R}/issues/47`) return { body }; throw new Error(p); }, getAll: async () => comments, post: async () => ({}) };
    const list = await realDeps({ client, now: NOW, repoDir: '/x/', mods: {}, fileExists: () => false }).wakeCandidates();
    expect(list.map((x) => x.session)).toEqual([...rows.map((r) => r.session), 'session_SPR']);
    expect(list.at(-1)).toEqual({ session: 'session_SPR', label: 'Mốc sprint S3', woken: 1 });
  });
});

describe('realDeps.questions ("Hỏi PM:", PO 18/12)', () => {
  it('đọc bình luận Issue/PR toàn repo trong 6 giờ gần đây rồi lọc câu hỏi chưa trả lời', async () => {
    const paths = [];
    const comments = [
      { body: 'Hỏi PM: được sửa FarmScene không?', created_at: iso(0.5), user: { login: 'Lycat0202' }, issue_url: `https://api.github.com/${R}/issues/288`, html_url: 'u288' },
      { body: 'xong', created_at: iso(0.2), user: { login: 'Lycat0202' }, issue_url: `https://api.github.com/${R}/issues/288`, html_url: 'u2' },
    ];
    const client = { getAll: async (p) => { paths.push(p); return comments; }, get: async () => ({}), post: async () => ({}) };
    const d = realDeps({ client, now: NOW, repoDir: '/x/', mods: {}, fileExists: () => false });
    expect(await d.questions()).toEqual([{ issue: 288, stage: 'new', author: 'Lycat0202', at: iso(0.5), url: 'u288', text: 'Hỏi PM: được sửa FarmScene không?' }]);
    expect(paths).toEqual([`${R}/issues/comments?since=${encodeURIComponent(iso(6))}&sort=created&direction=asc`]);
  });
});
