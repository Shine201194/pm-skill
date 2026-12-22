import { describe, expect, it } from 'vitest';
import { precheckOpenedMarkers, archiveCandidates, archivedMarker, countWoke, wokeMarker, conflictOpenedMarkers, parseOpened, reviewOpenedMarkers, sprintOpenedMarker } from '../scripts/lib/dispatch.mjs';

const NOW = new Date('2026-12-03T05:00:00Z');
const iso = (min) => new Date(NOW.getTime() - min * 60000).toISOString();
const pm = (body, min = 60) => ({ user: { login: 'Shine201194' }, body: `x\n\n${body}\n— PM (Claude)`, created_at: iso(min) });
const dev = (body, min = 60) => ({ user: { login: 'Lycat0202' }, body, created_at: iso(min) });

describe('dấu mở phiên (đăng SAU khi create_session thành công)', () => {
  it('review: một dấu trên PR (cổng đọc theo tiền tố sha) và một dấu trên #47 (để archive)', () => {
    expect(reviewOpenedMarkers({ pr: 7, head: 'a7', reviewer: 'opus', session: 'session_A' })).toEqual({
      pr: '<!-- pm-review-dispatch sha=a7 reviewer=opus session=session_A -->',
      registry: '<!-- pm-session-open review pr=7 sha=a7 session=session_A -->',
    });
  });
  it('mốc sprint và đã archive', () => {
    expect(sprintOpenedMarker({ sprint: 'S1', session: 'session_B' })).toBe('<!-- pm-session-open sprint S1 session=session_B -->');
    expect(archivedMarker('session_B')).toBe('<!-- pm-archived session=session_B -->');
  });
  it('từ chối giá trị lạ (không cho chèn dấu khác)', () => {
    expect(() => reviewOpenedMarkers({ pr: 7, head: 'a7 -->', reviewer: 'opus', session: 'session_A' })).toThrow();
    expect(() => reviewOpenedMarkers({ pr: 7, head: 'abc', reviewer: 'haiku', session: 'session_A' })).toThrow();
    expect(() => sprintOpenedMarker({ sprint: 'S1', session: 'x y' })).toThrow();
    expect(() => reviewOpenedMarkers({ pr: '1e1', head: 'a7', reviewer: 'opus', session: 'session_A' })).toThrow();
  });
});

describe('parseOpened: đọc dấu trên #47', () => {
  it('chỉ tin tài khoản PM; bỏ phiên đã có dấu archived', () => {
    const list = parseOpened([
      pm('<!-- pm-session-open review pr=7 sha=a7 session=session_A -->', 50),
      pm('<!-- pm-session-open sprint S1 session=session_B -->', 40),
      dev('<!-- pm-session-open review pr=8 sha=a8 session=session_C -->'),
      pm('<!-- pm-session-open review pr=9 sha=a9 session=session_D -->'),
      pm('<!-- pm-archived session=session_D -->', 10),
    ]);
    expect(list).toEqual([
      { type: 'review', pr: 7, head: 'a7', session: 'session_A', at: Date.parse(iso(50)) },
      { type: 'sprint', sprint: 'S1', session: 'session_B', at: Date.parse(iso(40)) },
    ]);
  });
});

describe('archiveCandidates', () => {
  const opened = [
    { type: 'review', pr: 7, head: 'a7', session: 'session_A', at: Date.parse(iso(50)) },
    { type: 'review', pr: 8, head: 'a8', session: 'session_B', at: Date.parse(iso(50)) },
    { type: 'review', pr: 9, head: 'a9', session: 'session_C', at: Date.parse(iso(50)) },
    { type: 'sprint', sprint: 'S1', session: 'session_D', at: Date.parse(iso(50)) },
    { type: 'sprint', sprint: 'S2', session: 'session_E', at: Date.parse(iso(50)) },
  ];
  it('review xong khi đã có verdict cho đúng head hoặc PR đã đóng; mốc sprint xong khi có docs/reviews/v0.N.md', () => {
    const out = archiveCandidates(opened, {
      now: NOW,
      prDone: (pr, head) => (pr === 7 && head === 'a7') || pr === 9,
      reviewFileExists: (v) => v === 'v0.2',
    });
    expect(out.map((x) => [x.session, x.reason])).toEqual([['session_A', 'review PR #7 xong'], ['session_C', 'review PR #9 xong'], ['session_D', 'mốc sprint S1 xong']]);
    expect(out[0].confirm).toBe('node scripts/pm-opened.mjs archived --session session_A');
  });
  it('phiên mới mở (< 15 phút) chưa xét', () => {
    const fresh = [{ type: 'review', pr: 7, head: 'a7', session: 'session_A', at: Date.parse(iso(5)) }];
    expect(archiveCandidates(fresh, { now: NOW, prDone: () => true, reviewFileExists: () => true })).toEqual([]);
  });
});

describe('phiên gỡ conflict PR của PM', () => {
  it('dấu mở phiên: trên PR (cổng không mở trùng) và trên #47 (để archive)', () => {
    expect(conflictOpenedMarkers({ pr: 116, head: 'abc1', session: 'session_K' })).toEqual({
      pr: '<!-- pm-conflict-dispatch sha=abc1 session=session_K -->',
      registry: '<!-- pm-session-open conflict pr=116 sha=abc1 session=session_K -->',
    });
    expect(() => conflictOpenedMarkers({ pr: 'x', head: 'abc1', session: 'session_K' })).toThrow(/không hợp lệ/);
  });
  it('parseOpened đọc phiên conflict; archive khi PR đã đổi head hoặc đóng', () => {
    const body = '<!-- pm-session-open conflict pr=116 sha=abc1 session=session_K -->';
    const opened = parseOpened([{ user: { login: 'Shine201194' }, body, created_at: iso(50) }]);
    expect(opened).toEqual([{ type: 'conflict', pr: 116, head: 'abc1', session: 'session_K', at: Date.parse(iso(50)) }]);
    const base = { now: NOW, prDone: () => false, reviewFileExists: () => false };
    expect(archiveCandidates(opened, { ...base, conflictDone: () => false })).toEqual([]);
    expect(archiveCandidates(opened, { ...base, conflictDone: (pr, head) => pr === 116 && head === 'abc1' })).toMatchObject([{ session: 'session_K', reason: 'gỡ conflict PR #116 xong' }]);
  });
});

describe('đánh thức phiên kẹt (PO 09/12)', () => {
  it('wokeMarker + countWoke chỉ tính dấu của PM, theo từng phiên', () => {
    expect(wokeMarker('session_A')).toBe('<!-- pm-woke session=session_A -->');
    expect(() => wokeMarker('x')).toThrow();
    const c = countWoke([pm(wokeMarker('session_A')), pm(wokeMarker('session_A')), pm(wokeMarker('session_B')), dev(wokeMarker('session_B'))]);
    expect(c.get('session_A')).toBe(2);
    expect(c.get('session_B')).toBe(1);
  });
});

describe('phiên xem hình trước (PO 22/12)', () => {
  it('dấu mở đọc lại được; archive khi precheckDone (có kết quả, head đổi hoặc PR đóng)', () => {
    const m = precheckOpenedMarkers({ pr: '80', head: 'abc1', session: 'session_P' });
    expect(m.pr).toBe('<!-- pm-precheck-dispatch sha=abc1 session=session_P -->');
    const opened = parseOpened([{ user: { login: 'Shine201194' }, created_at: '2026-12-22T00:00:00Z', body: m.registry }]);
    expect(opened).toEqual([expect.objectContaining({ type: 'precheck', pr: 80, head: 'abc1', session: 'session_P' })]);
    const base = { now: new Date('2026-12-22T01:00:00Z'), prDone: () => false, reviewFileExists: () => false };
    expect(archiveCandidates(opened, base)).toEqual([]);
    expect(archiveCandidates(opened, { ...base, precheckDone: () => true })).toEqual([expect.objectContaining({ session: 'session_P' })]);
  });
});
