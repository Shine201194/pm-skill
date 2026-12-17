import { describe, expect, it } from 'vitest';
import { failRelays, relayedMarker } from '../scripts/lib/relay.mjs';

const H = 'a'.repeat(40);
const H2 = 'b'.repeat(40);
const S = 'session_01FAKEWORK';
const verdict = (result, sha, login = 'Shine201194', at = '2026-12-04T05:31:00Z') => ({
  user: { login }, created_at: at, html_url: `https://github.com/x/y/pull/139#c-${result}`,
  body: `## Verdict\nlỗi\n\n<!-- pm-verdict: ${result} sha=${sha} -->\n<!-- pm-reviewer: opus -->`,
});
const test = (result, sha, at = '2026-12-17T14:39:00Z') => ({
  user: { login: 'Shine201194' }, created_at: at, html_url: `https://github.com/x/y/pull/319#t-${result}`,
  body: `**Test cổng merge: ${result === 'PASS' ? 'ĐẠT' : 'LỖI'}**\n\n<!-- pm-test: ${result} sha=${sha} base=${'c'.repeat(40)} -->`,
});
const pr = (o = {}) => ({ number: 139, headSha: H, body: 'Closes #133', comments: [verdict('FAIL', H)], ...o });
const row = (o = {}) => ({ issue: 133, session: S, status: 'đang làm', ...o });

describe('failRelays: verdict FAIL trên head hiện tại → nhắn phiên đang làm PR', () => {
  it('khớp phiên qua Issue mà PR đóng (Closes #N)', () => {
    expect(failRelays([pr()], [row()])).toEqual([
      { pr: 139, head: H, session: S, url: 'https://github.com/x/y/pull/139#c-FAIL', kind: 'verdict' },
    ]);
  });
  it('khớp phiên nhận lại PR (dòng sổ ghi số PR)', () => {
    expect(failRelays([pr({ body: '' })], [row({ issue: 139 })])).toHaveLength(1);
  });
  it('không nhắn khi: verdict cho head cũ, PASS mới hơn, đã nhắn cho head này, không có phiên, verdict không đáng tin', () => {
    expect(failRelays([pr({ headSha: H2 })], [row()])).toEqual([]);
    expect(failRelays([pr({ comments: [verdict('FAIL', H), verdict('PASS', H, 'Shine201194', '2026-12-04T06:00:00Z')] })], [row()])).toEqual([]);
    expect(failRelays([pr({ comments: [verdict('FAIL', H), { user: { login: 'Shine201194' }, created_at: '2026-12-04T06:00:00Z', body: `ok\n\n${relayedMarker({ head: H, session: S })}` }] })], [row()])).toEqual([]);
    expect(failRelays([pr()], [])).toEqual([]);
    expect(failRelays([pr({ comments: [verdict('FAIL', H, 'Lycat0202')] })], [row()])).toEqual([]);
  });
  it('pm-test FAIL trên head hiện tại cũng được nhắn (17/12: PR #319 nằm chờ 4 giờ)', () => {
    expect(failRelays([pr({ comments: [test('FAIL', H)] })], [row()])).toEqual([
      { pr: 139, head: H, session: S, url: 'https://github.com/x/y/pull/319#t-FAIL', kind: 'test' },
    ]);
  });
  it('pm-test: không nhắn khi PASS mới hơn trên cùng head, hoặc đã nhắn sau lần FAIL đó; nhắn lại khi FAIL mới hơn dấu đã nhắn', () => {
    expect(failRelays([pr({ comments: [test('FAIL', H), test('PASS', H, '2026-12-17T15:37:00Z')] })], [row()])).toEqual([]);
    const relayed = { user: { login: 'Shine201194' }, created_at: '2026-12-17T15:00:00Z', body: `ok\n\n${relayedMarker({ head: H, session: S })}` };
    expect(failRelays([pr({ comments: [test('FAIL', H), relayed] })], [row()])).toEqual([]);
    expect(failRelays([pr({ comments: [test('FAIL', H), relayed, verdict('FAIL', H, 'Shine201194', '2026-12-17T16:00:00Z')] })], [row()])).toHaveLength(1);
  });
  it('dòng sổ thiếu mã phiên hợp lệ thì bỏ qua', () => {
    expect(failRelays([pr()], [row({ session: '—' })])).toEqual([]);
  });
  it('relayedMarker kiểm tham số', () => {
    expect(relayedMarker({ head: H, session: S })).toBe(`<!-- pm-fail-relayed sha=${H} session=${S} -->`);
    expect(() => relayedMarker({ head: 'x', session: S })).toThrow();
    expect(() => relayedMarker({ head: H, session: '<SESSION_ID>' })).toThrow();
  });
});
