import { describe, it, expect } from 'vitest';
import { pendingQuestions } from '../scripts/lib/questions.mjs';

const NOW = new Date('2026-12-19T03:15:00Z');
const at = (minAgo) => new Date(NOW.getTime() - minAgo * 60000).toISOString();
let id = 0;
const c = (issue, minAgo, body, login = 'Lycat0202') => ({
  id: ++id, body, created_at: at(minAgo), user: { login },
  issue_url: `https://api.github.com/repos/Shine201194/happy-farm/issues/${issue}`,
  html_url: `https://github.com/Shine201194/happy-farm/issues/${issue}#issuecomment-${id}`,
});

describe('pendingQuestions: bình luận "Hỏi PM:" chưa có "Trả lời PM:"', () => {
  it('câu hỏi mới (< 60 phút) → new; 120–180 phút → remind; 240–300 phút → po; khoảng khác → không báo', () => {
    const r = pendingQuestions([
      c(1, 10, 'Hỏi PM: cho sửa FarmScene không?'),
      c(2, 70, 'Hỏi PM: câu 70 phút'),
      c(3, 150, 'Hỏi PM: câu 150 phút'),
      c(4, 250, 'Hỏi PM: câu 250 phút'),
      c(5, 400, 'Hỏi PM: câu 400 phút'),
    ], NOW);
    expect(r.map((q) => [q.issue, q.stage])).toEqual([[4, 'po'], [3, 'remind'], [1, 'new']]); // cũ trước
    expect(r[2]).toMatchObject({ author: 'Lycat0202', text: 'Hỏi PM: cho sửa FarmScene không?' });
    expect(r[2].url).toMatch(/issues\/1#issuecomment-/);
  });
  it('đã có "Trả lời PM:" sau câu hỏi trên cùng Issue → bỏ; trả lời trước câu hỏi hoặc ở Issue khác không tính', () => {
    const r = pendingQuestions([
      c(7, 30, 'Trả lời PM: câu cũ', 'Shine201194'),
      c(7, 20, 'Hỏi PM: câu mới'),
      c(8, 40, 'Hỏi PM: đã được trả lời'),
      c(8, 5, '  Trả lời PM: đồng ý', 'Shine201194'),
      c(9, 15, 'Trả lời PM: Issue khác', 'Shine201194'),
    ], NOW);
    expect(r.map((q) => q.issue)).toEqual([7]);
  });
  it('chỉ nhận "Hỏi PM:" ở đầu bình luận (bỏ khoảng trắng, không phân biệt hoa thường), cắt nội dung dài', () => {
    const long = `Hỏi PM: ${'x'.repeat(400)}`;
    const r = pendingQuestions([
      c(10, 5, 'Mình đã xong. Hỏi PM: giữa câu thì không tính'),
      c(11, 5, '\n  hỏi pm: chữ thường vẫn tính'),
      c(12, 5, long),
    ], NOW);
    expect(r.map((q) => q.issue)).toEqual([11, 12]);
    expect(r[1].text.length).toBeLessThanOrEqual(241);
  });
});
