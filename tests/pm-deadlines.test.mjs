import { describe, expect, it } from 'vitest';
import { runDeadlines } from '../scripts/pm-deadlines.mjs';

describe('runDeadlines', () => {
  it('đọc Issue mở (bỏ PR), áp dụng thao tác, gọi đúng API; --dry-run không ghi', async () => {
    const writes = [];
    const issues = [
      { number: 5, title: 'X', created_at: '2026-12-02T01:00:00Z', labels: [], assignees: [{ login: 'Lycat0202' }], body: '**Bắt đầu:** 2026-12-03T08:00+07:00\n**Hạn:** 2026-12-03T09:00+07:00' },
      { number: 6, title: 'PR', pull_request: {}, created_at: '2026-12-02T01:00:00Z', labels: [], assignees: [], body: '**Hạn:** 2026-12-03T09:00+07:00' },
    ];
    const mk = () => ({
      getAll: async () => issues,
      post: async (p, b) => { writes.push(['POST', p, b]); return {}; },
      del: async (p) => { writes.push(['DELETE', p]); return null; },
    });
    const now = new Date('2026-12-03T03:00:00Z'); // 10:00 VN, quá hạn 1 giờ
    const dry = await runDeadlines({ client: mk(), now, dryRun: true, runNudge: false });
    expect(dry.ops).toEqual(['#5 label tre-han', '#5 comment', '#5 comment', '#5 label bao-po']);
    expect(writes).toEqual([]);
    expect(dry.po_lines).toEqual(['Cần anh: #5 X quá hạn 1 giờ 0 phút (hạn 03/12 09:00, người làm: @Lycat0202)']);
    const live = await runDeadlines({ client: mk(), now, runNudge: false });
    expect(live.checked).toBe(1);
    expect(writes.some((w) => w[1].endsWith('/issues/5/labels') && w[2]['labels[]'] === 'tre-han')).toBe(true);
    expect(writes.some((w) => w[1].endsWith('/issues/5/comments') && /Quá hạn/.test(w[2]) && /— PM \(Claude\)/.test(w[2]))).toBe(true);
    expect(writes.some((w) => w[1].includes('/issues/6/'))).toBe(false);
  });
  it('ghi GitHub lỗi giữa chừng → vẫn trả po_lines và lỗi; nhãn bao-po chưa gắn nên nhịp sau báo lại (review pm-skill#1)', async () => {
    const writes = [];
    const issues = [{ number: 5, title: 'X', created_at: '2026-12-02T01:00:00Z', labels: [{ name: 'tre-han' }], assignees: [], body: '**Bắt đầu:** 2026-12-03T08:00+07:00\n**Hạn:** 2026-12-03T09:00+07:00' }];
    const client = {
      getAll: async () => issues,
      post: async (p, b) => { if (p.endsWith('/comments')) throw new Error('GitHub API lỗi: HTTP 502'); writes.push([p, b]); return {}; },
      del: async () => null,
    };
    const r = await runDeadlines({ client, now: new Date('2026-12-03T03:00:00Z'), runNudge: false });
    expect(r.po_lines).toEqual(['Cần anh: #5 X quá hạn 1 giờ 0 phút (hạn 03/12 09:00, người làm: chưa giao)']);
    expect(r.errors).toEqual(['#5: GitHub API lỗi: HTTP 502']);
    expect(r.ok).toBe(false);
    expect(writes.some((w) => w[1]?.['labels[]'] === 'bao-po')).toBe(false);
  });
});
