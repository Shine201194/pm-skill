import { describe, expect, it } from 'vitest';
import { runOpened } from '../scripts/pm-opened.mjs';

const R = 'repos/Shine201194/happy-farm';
function fake() {
  const posts = [];
  return { posts, client: { post: async (path, body) => { posts.push([path, body]); return {}; } } };
}

describe('pm-opened: đăng dấu SAU khi mở/archive phiên thành công (D-032)', () => {
  it('review: dấu trên PR (cổng không mở trùng) và trên #47 (để archive)', async () => {
    const f = fake();
    const r = await runOpened(['review', '--pr', '7', '--head', 'abc123', '--reviewer', 'opus', '--session', 'session_X'], { client: f.client });
    expect(r).toMatchObject({ ok: true, action: 'review' });
    expect(f.posts.map((p) => p[0])).toEqual([`${R}/issues/47/comments`, `${R}/issues/7/comments`]);
    expect(f.posts[1][1]).toContain('\n<!-- pm-review-dispatch sha=abc123 reviewer=opus session=session_X -->\n— PM (Claude)');
    expect(f.posts[0][1]).toContain('<!-- pm-session-open review pr=7 sha=abc123 session=session_X -->');
  });
  it('precheck: dấu trên #47 trước rồi trên PR, câu cho dev nói rõ không thay dòng DUYỆT', async () => {
    const f = fake();
    await runOpened(['precheck', '--pr', '80', '--head', 'abc1', '--session', 'session_P'], { client: f.client });
    expect(f.posts.map((p) => p[0])).toEqual([`${R}/issues/47/comments`, `${R}/issues/80/comments`]);
    expect(f.posts[0][1]).toContain('<!-- pm-session-open precheck pr=80 sha=abc1 session=session_P -->');
    expect(f.posts[1][1]).toMatch(/không thay dòng DUYỆT[\s\S]*<!-- pm-precheck-dispatch sha=abc1 session=session_P -->/);
  });
  it('conflict: dấu trên #47 trước rồi trên PR', async () => {
    const f = fake();
    await runOpened(['conflict', '--pr', '116', '--head', 'abc1', '--session', 'session_K'], { client: f.client });
    expect(f.posts.map((p) => p[0])).toEqual([`${R}/issues/47/comments`, `${R}/issues/116/comments`]);
    expect(f.posts[0][1]).toContain('<!-- pm-session-open conflict pr=116 sha=abc1 session=session_K -->');
    expect(f.posts[1][1]).toContain('<!-- pm-conflict-dispatch sha=abc1 session=session_K -->');
  });
  it('woke: dấu đã nhắn phiên kẹt trên #47', async () => {
    const f = fake();
    await runOpened(['woke', '--session', 'session_W'], { client: f.client });
    expect(f.posts).toEqual([[`${R}/issues/47/comments`, expect.stringContaining('<!-- pm-woke session=session_W -->')]]);
  });
  it('sprint và archived: chỉ đăng lên #47', async () => {
    const f = fake();
    await runOpened(['sprint', '--sprint', 'S1', '--session', 'session_Y'], { client: f.client });
    await runOpened(['archived', '--session', 'session_Y'], { client: f.client });
    expect(f.posts.map((p) => p[0])).toEqual([`${R}/issues/47/comments`, `${R}/issues/47/comments`]);
    expect(f.posts[0][1]).toContain('<!-- pm-session-open sprint S1 session=session_Y -->');
    expect(f.posts[1][1]).toContain('<!-- pm-archived session=session_Y -->');
  });
  it('relayed: dấu đã nhắn verdict FAIL vào phiên, đăng trên PR', async () => {
    const f = fake();
    const r = await runOpened(['relayed', '--pr', '139', '--head', 'abc1234', '--session', 'session_Z'], { client: f.client });
    expect(r).toMatchObject({ ok: true, action: 'relayed' });
    expect(f.posts.map((p) => p[0])).toEqual([`${R}/issues/139/comments`]);
    expect(f.posts[0][1]).toContain('<!-- pm-fail-relayed sha=abc1234 session=session_Z -->');
  });
  it('thiếu/sai tham số hoặc còn chữ <SESSION_ID> → lỗi, không đăng gì', async () => {
    const f = fake();
    await expect(runOpened(['review', '--pr', '7', '--head', 'abc', '--reviewer', 'opus', '--session', '<SESSION_ID>'], { client: f.client })).rejects.toThrow();
    await expect(runOpened(['sprint', '--session', 'session_Y'], { client: f.client })).rejects.toThrow();
    await expect(runOpened(['relayed', '--pr', '139', '--head', 'abc1234', '--session', '<SESSION_ID>'], { client: f.client })).rejects.toThrow();
    await expect(runOpened(['bogus'], { client: f.client })).rejects.toThrow();
    expect(f.posts).toEqual([]);
  });
});
