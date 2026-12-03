import { describe, expect, it } from 'vitest';
import { runDaily } from '../scripts/pm-daily.mjs';
import { issue, makeWorld, pr } from './helpers.mjs';

// 00:00 ngày 03/12 giờ VN: nhịp đầu ngày của PM trực → tổng kết ngày 02/12 (00:00→00:00 giờ VN)
const NOW = new Date('2026-12-02T17:00:05Z');
const merged = (n, who, at, o = {}) => pr(n, { state: 'closed', merged_at: at, closed_at: at, user: { login: who }, ...o });

function world(over = {}) {
  const w = makeWorld(over);
  return { ...w, run: (o = {}) => runDaily({ client: w.client, now: NOW, readFile: w.readFile, fileExists: w.fileExists, ...o }) };
}

describe('pm-daily', () => {
  it('ngày rỗng: vẫn in bản tổng kết ngắn, đúng cửa sổ ngày', async () => {
    const r = await world().run();
    expect(r.lines[0]).toBe('📅 Tổng kết ngày 02/12/2026 (00:00→24:00 giờ VN)');
    expect(r.lines.join('\n')).toMatch(/PR đã merge: 0/);
    expect(r.lines.join('\n')).toMatch(/Issue: tạo 0 · xong 0 · đóng không làm 0/);
    expect(r.lines.length).toBeLessThan(15);
  });
  it('tính đúng trong cửa sổ ngày, loại hôm trước/hôm sau', async () => {
    const w = world({
      sinceIssues: [
        issue(70, { created_at: '2026-12-02T03:00:00Z', assignees: [{ login: 'Lycat0202' }] }),
        issue(71, { created_at: '2026-12-01T16:59:00Z' }), // 23:59 01/12 giờ VN: ngoài cửa sổ
        issue(48, { created_at: '2026-11-30T00:00:00Z', state: 'closed', closed_at: '2026-12-02T12:30:00Z', state_reason: 'completed' }),
        issue(49, { created_at: '2026-11-30T00:00:00Z', state: 'closed', closed_at: '2026-12-02T13:00:00Z', state_reason: 'not_planned' }),
        issue(50, { created_at: '2026-11-30T00:00:00Z', state: 'closed', closed_at: '2026-12-02T17:30:00Z', state_reason: 'completed' }), // sau 00:00 03/12: ngoài
      ],
      closedPrs: [
        merged(58, 'Lycat0202', '2026-12-02T12:10:00Z', { body: 'Closes #48', title: 'feat: Đơn hàng' }),
        merged(57, 'Shine201194', '2026-12-02T09:00:00Z'),
        merged(40, 'luthecat0202', '2026-12-01T10:00:00Z'), // hôm trước
      ],
    });
    const text = (await w.run()).lines.join('\n');
    expect(text).toMatch(/PR đã merge: 2 — #57 PR 57 \(PM\); #58 feat: Đơn hàng \(Lycat\)/);
    expect(text).toMatch(/Issue: tạo 1 · xong 1 · đóng không làm 1/);
    expect(text).toMatch(/Việc xong theo người: Lucat 0 · Lycat 1 · PM 0/);
  });
  it('PR đang mở (đếm nháp); phiên PM; sprint; cần PO; không còn dòng CI (Actions đã bỏ)', async () => {
    const w = world({
      openPrs: [pr(53), pr(46, { draft: true }), pr(44)],
      openIssues: [issue(44, { labels: [{ name: 'needs-po' }], pull_request: {} }), issue(90, { labels: [{ name: 'needs-po' }] })],
    });
    const text = (await w.run()).lines.join('\n');
    expect(text).toMatch(/PR đang mở: 3 \(nháp: 1\)/);
    expect(text).toMatch(/Phiên PM đang mở: 2/);
    expect(text).toMatch(/Sprint S1: kết thúc 03\/12 09:00 \(còn 9 giờ\)/);
    expect(text).toMatch(/Cần PO quyết: #44, #90/);
    expect(text).not.toMatch(/CI/);
    expect(w.calls.some((c) => /check-runs|pulls\/\d+/.test(c))).toBe(false);
  });
  it('luôn dưới 15 dòng dù có rất nhiều PR/Issue; danh sách PR cắt gọn', async () => {
    const many = Array.from({ length: 30 }, (_, i) => merged(100 + i, 'luthecat0202', '2026-12-02T10:00:00Z'));
    const w = world({ closedPrs: many, openIssues: Array.from({ length: 30 }, (_, i) => issue(200 + i, { labels: [{ name: 'needs-po' }] })) });
    const r = await w.run();
    expect(r.lines.length).toBeLessThan(15);
    expect(r.lines.join('\n')).toMatch(/PR đã merge: 30 .*\+\d+ nữa/);
  });
  it('--date chọn ngày khác; --today tổng kết từ 00:00 đến giờ chạy', async () => {
    const w = world();
    expect((await w.run({ date: '2026-12-01' })).lines[0]).toMatch(/01\/12\/2026 \(00:00→24:00/);
    expect((await w.run({ today: true, now: new Date('2026-12-02T05:00:00Z') })).lines[0]).toMatch(/02\/12\/2026 \(00:00→12:00 giờ VN, chưa hết ngày\)/);
  });
  it('lỗi API: ném lỗi rõ, không in bản tổng kết sai', async () => {
    await expect(world({ fail: /pulls\?state=closed/ }).run()).rejects.toThrow(/GitHub API lỗi/);
  });
  it('--date sai định dạng', async () => {
    await expect(world().run({ date: '02/12' })).rejects.toThrow(/--date/);
  });
});
