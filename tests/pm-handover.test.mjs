import { describe, expect, it } from 'vitest';
import { createClient } from '../scripts/lib/gh.mjs';
import { unansweredQuestions } from '../scripts/lib/questions.mjs';
import { runHandover } from '../scripts/pm-handover.mjs';
import { issue, pr, R, REG } from './helpers.mjs';

const NOW = new Date('2026-12-25T16:30:00Z'); // 23:30 giờ VN
const SHA = (c) => c.repeat(40);
const comment = (n, body, login = 'Lycat0202', at = '2026-12-25T15:00:00Z') => ({ body, created_at: at, user: { login }, issue_url: `https://api.github.com/${R}/issues/${n}`, html_url: `https://github.com/x/${n}#c` });

/** Client giả chỉ cho GET: bàn giao không được ghi gì lên GitHub. */
function fake({ prs = [], issues = [], merged = [], comments = {}, repoComments = [], registry = REG, fail } = {}) {
  const calls = [];
  const client = createClient(async (method, raw) => {
    if (method !== 'GET') throw new Error(`pm-handover không được ghi: ${method} ${raw}`);
    const page = Number(/[?&]page=(\d+)/.exec(raw)?.[1] ?? 1);
    const path = raw.replace(/[?&]per_page=100&page=\d+$/, '');
    calls.push(path);
    if (fail?.test(path)) throw new Error('HTTP 500');
    if (page > 1) return [];
    if (path === `${R}/issues/47`) return { number: 47, body: registry };
    if (path === `${R}/git/ref/heads/main`) return { object: { sha: SHA('a') } };
    if (path === `${R}/pulls?state=open`) return prs;
    if (path === `${R}/issues?state=open`) return [...issues, issue(47), ...prs.map((p) => issue(p.number, { title: p.title, labels: p.labels ?? [], pull_request: {} }))];
    if (path.startsWith(`${R}/pulls?state=closed`)) return merged;
    if (path.startsWith(`${R}/issues/comments?since=`)) return repoComments;
    let m = /\/issues\/(\d+)\/comments$/.exec(path);
    if (m) return comments[m[1]] ?? [];
    m = /\/pulls\/(\d+)$/.exec(path);
    if (m) return { ...prs.find((p) => p.number === Number(m[1])), mergeable_state: 'clean', changed_files: 1 };
    if (/\/pulls\/\d+\/files$/.test(path)) return [{ filename: 'src/game/ui/a.ts', additions: 5, deletions: 1 }];
    if (/\/pulls\/\d+\/reviews$/.test(path)) return [];
    if (/\/compare\//.test(path)) return { status: 'ahead', files: [], merge_base_commit: { sha: SHA('a') } };
    throw new Error(`cuộc gọi không dự kiến: ${raw}`);
  });
  return { client, calls, run: () => runHandover({ client, now: NOW }) };
}
const devPr = (n, o = {}) => pr(n, { created_at: '2026-12-25T10:00:00Z', base: { ref: 'main' }, head: { ref: `luthecat0202/${n}-x`, sha: SHA('b') }, ...o });

describe('pm-handover', () => {
  it('đầu bản: giờ VN, main, phiên cố định, phiên việc trong sổ #47', async () => {
    const out = await fake().run();
    expect(out).toMatch(/^# Tình hình Vườn Nhỏ, 25\/12 23:30/);
    expect(out).toContain('main: aaaaaaa');
    expect(out).toMatch(/PM trực: session_\w+/);
    expect(out).toMatch(/- #59: session_\w+/);
  });

  it('PR vào main: ghi việc cổng đang chờ; nháp ghi rõ là nháp', async () => {
    const out = await fake({ prs: [devPr(5, { title: 'Sửa kho' }), devPr(6, { title: 'Bản thử', draft: true })] }).run();
    expect(out).toContain('PR đang mở (2)');
    expect(out).toMatch(/- #5 Lucat: Sửa kho · .+ · bbbbbbb/);
    expect(out).toMatch(/- #6 Lucat \(nháp\): Bản thử · bbbbbbb/);
  });

  it('PR vào nhánh chung: gom theo nhánh, đọc DUYỆT trên đúng head', async () => {
    const base = { ref: 'claude/v13-chung' };
    const out = await fake({
      prs: [devPr(7, { base }), devPr(8, { base }), devPr(9, { base })],
      comments: { 7: [comment(7, `Ổn\nDUYỆT: ĐẠT ${SHA('b')}`)], 8: [comment(8, `DUYỆT: ĐẠT ${SHA('c')}`)], 9: [comment(9, 'DUYỆT: CẦN SỬA bbbbbbb')] },
    }).run();
    expect(out).toContain('Vào claude/v13-chung:');
    expect(out).toMatch(/- #7 .* · DUYỆT: ĐẠT · /);
    expect(out).toMatch(/- #8 .* · chưa có DUYỆT trên head này · /);
    expect(out).toMatch(/- #9 .* · DUYỆT: CẦN SỬA · /);
  });

  it('Issue: P0 trước, kèm người làm và nhãn đáng chú ý; không lẫn PR và sổ #47', async () => {
    const out = await fake({
      prs: [devPr(5)],
      issues: [
        issue(20, { title: '[P1] Hai', labels: [{ name: 'task' }, { name: 'blocked' }] }),
        issue(21, { title: '[P0] Một', assignees: [{ login: 'Lycat0202' }] }),
      ],
    }).run();
    const section = out.slice(out.indexOf('## Issue đang mở'));
    expect(section).toContain('## Issue đang mở (2)');
    expect(section.indexOf('#21')).toBeLessThan(section.indexOf('#20'));
    expect(section).toContain('- #21 [P0] Một · Lycat');
    expect(section).toContain('- #20 [P1] Hai · chưa giao · blocked');
    expect(section).not.toMatch(/#47|#5 /);
  });

  it('cần PO, Hỏi PM chưa trả lời, PR vừa merge trong 24 giờ', async () => {
    const out = await fake({
      issues: [issue(30, { title: 'Chọn màu', labels: [{ name: 'needs-po' }] })],
      repoComments: [comment(31, 'Hỏi PM: giá lúa bao nhiêu?', 'luthecat0202', '2026-12-25T01:00:00Z')],
      merged: [devPr(40, { title: 'Mới', merged_at: '2026-12-25T08:00:00Z' }), devPr(41, { title: 'Cũ', merged_at: '2026-12-23T08:00:00Z' }), devPr(42, { title: 'Đóng' })],
    }).run();
    expect(out).toMatch(/## Cần PO quyết \(1\)\n- #30 Chọn màu/);
    expect(out).toMatch(/## Hỏi PM chưa trả lời \(1\)\n- #31 luthecat0202: Hỏi PM: giá lúa bao nhiêu\?/);
    expect(out).toMatch(/## PR đã merge 24 giờ qua \(1\)\n- #40 Lucat: Mới/);
    expect(out).not.toMatch(/Cũ|Đóng/);
  });

  it('PR đã merge: ghi nhánh đích nếu không phải main, không ghi "nháp"', async () => {
    const out = await fake({ merged: [devPr(43, { draft: true, base: { ref: 'claude/v13-chung' }, merged_at: '2026-12-25T08:00:00Z' })] }).run();
    expect(out).toContain('- #43 Lucat: PR 43 · vào claude/v13-chung · 25/12 15:00');
  });

  it('PR của PM vào nhánh khác: chỉ ghi DUYỆT khi có', async () => {
    const o = { base: { ref: 'claude/x' }, user: { login: 'Shine201194' } };
    const out = await fake({ prs: [devPr(10, o), devPr(11, o)], comments: { 11: [comment(11, 'DUYỆT: ĐẠT bbbbbbb')] } }).run();
    expect(out).toContain('- #10 PM: PR 10 · bbbbbbb');
    expect(out).toContain('- #11 PM: PR 11 · DUYỆT: ĐẠT · bbbbbbb');
  });

  it('mục rỗng ghi "không có", danh sách quá dài thì ghi rõ còn bao nhiêu', async () => {
    const out = await fake({ issues: Array.from({ length: 70 }, (_, i) => issue(100 + i)) }).run();
    expect(out).toMatch(/## Hỏi PM chưa trả lời \(0\)\nkhông có/);
    expect(out).toContain('(+20 nữa');
    const busy = await fake({ merged: Array.from({ length: 30 }, (_, i) => devPr(200 + i, { merged_at: '2026-12-25T08:00:00Z' })) }).run();
    expect(busy).toContain('## PR đã merge 24 giờ qua (30)');
    expect(busy).toContain('(+15 nữa');
  });

  it('GitHub lỗi thì ném lỗi, không in bản thiếu', async () => {
    await expect(fake({ fail: /pulls\?state=closed/ }).run()).rejects.toThrow(/500/);
  });
});

describe('unansweredQuestions', () => {
  it('mọi câu "Hỏi PM:" chưa có "Trả lời PM:" sau nó, bất kể tuổi', () => {
    const qs = [
      comment(1, 'Hỏi PM: a', 'x', '2026-12-25T01:00:00Z'),
      comment(2, 'Hỏi PM: b', 'x', '2026-12-25T01:00:00Z'), comment(2, 'Trả lời PM: c', 'Shine201194', '2026-12-25T02:00:00Z'),
    ];
    expect(unansweredQuestions(qs).map((q) => q.issue)).toEqual([1]);
  });
});
