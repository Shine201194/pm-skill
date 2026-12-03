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
  it('finishedSessions: review có verdict cho head MỚI HƠN (dev push sau khi mở phiên) cũng là xong', async () => {
    const f = fake([cm('Shine201194', '<!-- pm-session-open review pr=7 sha=aa7 session=session_A -->', 2)], {
      prs: { 7: { state: 'open' } },
      prComments: { 7: [cm('Shine201194', 'ĐẠT\n\n<!-- pm-verdict: PASS sha=bb7 -->\n<!-- pm-reviewer: opus -->', 1)] },
    });
    expect((await deps(f).finishedSessions()).map((x) => x.session)).toEqual(['session_A']);
  });
});
