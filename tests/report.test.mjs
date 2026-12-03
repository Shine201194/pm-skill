import { describe, expect, it } from 'vitest';
import {
  decideArchive, findMergedPrFor, parseSprints, personName, sprintsDueForReview,
} from '../scripts/lib/report.mjs';

const issue = (n, o = {}) => ({ number: n, title: `Issue ${n}`, state: 'open', labels: [], assignees: [], created_at: '2026-12-02T12:00:00Z', closed_at: null, state_reason: null, ...o });
const pr = (n, o = {}) => ({ number: n, title: `PR ${n}`, body: '', merged_at: '2026-12-02T13:00:00Z', closed_at: '2026-12-02T13:00:00Z', user: { login: 'luthecat0202' }, head: { ref: 'x/1-y' }, ...o });

describe('personName', () => {
  it('ánh xạ tên', () => {
    expect(personName('luthecat0202')).toBe('Lucat');
    expect(personName('Lycat0202')).toBe('Lycat');
    expect(personName('LYCAT0202')).toBe('Lycat');
    expect(personName('Shine201194')).toBe('PM');
    expect(personName('claude[bot]')).toBe('PM');
    expect(personName('ai-do')).toBe('PM');
    expect(personName(undefined)).toBe('PM');
  });
});

describe('findMergedPrFor', () => {
  it('khớp từ khóa đóng Issue trong body', () => {
    expect(findMergedPrFor(5, [pr(10, { body: 'Closes #5' })]).number).toBe(10);
    expect(findMergedPrFor(5, [pr(10, { body: 'fixes #5\n' })]).number).toBe(10);
    expect(findMergedPrFor(5, [pr(10, { body: 'Resolved #5.' })]).number).toBe(10);
  });
  it('không khớp nhầm #50 hay PR chưa merge', () => {
    expect(findMergedPrFor(5, [pr(10, { body: 'Closes #50' })])).toBeUndefined();
    expect(findMergedPrFor(5, [pr(10, { body: 'Closes #5', merged_at: null })])).toBeUndefined();
  });
  it('khớp theo tên nhánh <login>/<số>-...', () => {
    expect(findMergedPrFor(63, [pr(70, { head: { ref: 'claude/63-pm-scripts' } })]).number).toBe(70);
    expect(findMergedPrFor(6, [pr(70, { head: { ref: 'claude/63-pm-scripts' } })])).toBeUndefined();
  });
  it('body null không làm vỡ', () => expect(findMergedPrFor(5, [pr(10, { body: null })])).toBeUndefined());
});

describe('decideArchive', () => {
  const row = { issue: 5, session: 'session_A', pr: '—' };
  it('PR merge → archive, ghi PR', () => {
    expect(decideArchive(row, { issue: issue(5), prs: [pr(20, { body: 'Closes #5' })] })).toEqual({ issue: 5, session: 'session_A', pr: '#20 (merged)', reason: 'merged' });
  });
  it('dùng số PR ghi trong dòng sổ phiên khi có', () => {
    expect(decideArchive({ ...row, pr: '#33' }, { issue: issue(5), prs: [pr(33, { body: '' })] })?.pr).toBe('#33 (merged)');
  });
  it('Issue đóng không có PR merge → đóng không merge', () => {
    expect(decideArchive(row, { issue: issue(5, { state: 'closed' }), prs: [] })).toMatchObject({ pr: '— (đóng không merge)', reason: 'closed_no_merge' });
  });
  it('còn đang làm → null', () => expect(decideArchive(row, { issue: issue(5), prs: [pr(20, { body: 'Closes #6' })] })).toBeNull());
});

describe('sprints', () => {
  const MD = `| Sprint | Mốc | Thời gian (giờ VN) | Mục tiêu |
|---|---|---|---|
| S1 | M1 | 02/12 09:00 → 03/12 09:00 | Trồng, mua hạt |
| S2 | M2 | 03/12 09:00 → 03/12 21:00 | Đơn hàng |
`;
  it('parse bảng', () => {
    const s = parseSprints(MD, 2026);
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ name: 'S1', version: 'v0.2', goal: 'Trồng, mua hạt' });
    expect(s[0].end.toISOString()).toBe('2026-12-03T02:00:00.000Z');
  });
  it('không có bảng sprint → ném lỗi (không đoán)', () => expect(() => parseSprints('# trống', 2026)).toThrow(/SPRINTS/));
  it('sprint đã kết thúc mà chưa có file review thì "đến hạn"', () => {
    const s = parseSprints(MD, 2026);
    const now = new Date('2026-12-03T05:00:00Z'); // 12:00 03/12: S1 xong, S2 chưa
    expect(sprintsDueForReview(s, now, () => false).map((x) => x.name)).toEqual(['S1']);
    expect(sprintsDueForReview(s, now, (v) => v === 'v0.2')).toEqual([]);
    expect(sprintsDueForReview(s, new Date('2026-12-02T20:00:00Z'), () => false)).toEqual([]);
  });
});

describe('classifyClosed', () => {
  it('xong / không làm', async () => {
    const { classifyClosed } = await import('../scripts/lib/report.mjs');
    expect(classifyClosed(issue(5, { state: 'closed' }), [pr(9, { body: 'Closes #5', user: { login: 'Lycat0202' } })])).toEqual({ done: true, who: 'Lycat' });
    expect(classifyClosed(issue(5, { state: 'closed', state_reason: 'not_planned' }), [])).toEqual({ done: false });
    expect(classifyClosed(issue(5, { state: 'closed' }), [])).toEqual({ done: true, who: 'PM' });
  });
});

describe('poNotices (needs-po, nhắc lại sau 4 giờ)', () => {
  const NOW = new Date('2026-12-02T14:00:00Z');
  const open = [issue(44, { title: 'UI Kho', labels: [{ name: 'needs-po' }], pull_request: {}, html_url: 'https://github.com/o/r/pull/44' }), issue(9, { labels: [{ name: 'task' }] })];
  it('chưa từng báo → notify + dòng báo PO có tiêu đề và link', async () => {
    const { poNotices } = await import('../scripts/lib/report.mjs');
    const r = poNotices({ openIssues: open, poNotified: [], now: NOW });
    expect(r.needs_po).toEqual([{ number: 44, title: 'UI Kho', kind: 'pr', notify: true, line: 'Cần anh quyết: #44 UI Kho — https://github.com/o/r/pull/44' }]);
    expect(r.po_clear).toEqual([]);
  });
  it('mới báo dưới 4 giờ → không báo lặp; đủ 4 giờ → báo lại', async () => {
    const { poNotices } = await import('../scripts/lib/report.mjs');
    expect(poNotices({ openIssues: open, poNotified: [{ number: 44, at: '2026-12-02T20:00:00+07:00' }], now: NOW }).needs_po[0].notify).toBe(false); // 1 giờ trước
    expect(poNotices({ openIssues: open, poNotified: [{ number: 44, at: '2026-12-02T17:00:00+07:00' }], now: NOW }).needs_po[0].notify).toBe(true); // 4 giờ trước
  });
  it('mục đã hết needs-po thì vào po_clear; mốc hỏng thì coi như chưa báo', async () => {
    const { poNotices } = await import('../scripts/lib/report.mjs');
    expect(poNotices({ openIssues: [], poNotified: [{ number: 7, at: 'x' }], now: NOW }).po_clear).toEqual([7]);
    expect(poNotices({ openIssues: open, poNotified: [{ number: 44, at: 'hỏng' }], now: NOW }).needs_po[0].notify).toBe(true);
  });
  it('tạo link khi thiếu html_url', async () => {
    const { poNotices } = await import('../scripts/lib/report.mjs');
    const o = [issue(5, { labels: [{ name: 'needs-po' }] })];
    expect(poNotices({ openIssues: o, poNotified: [], now: NOW }).needs_po[0].line).toMatch(/— https:\/\/github\.com\/Shine201194\/happy-farm\/issues\/5$/);
  });
});
