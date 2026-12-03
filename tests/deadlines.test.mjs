import { describe, expect, it } from 'vitest';
import { decideDeadline } from '../scripts/lib/deadlines.mjs';

const NOW = new Date('2026-12-03T03:00:00Z'); // 10:00 VN 03/12
const mk = (o = {}) => ({
  number: 5, title: 'Việc X', created_at: '2026-12-02T01:00:00Z', labels: [], assignees: [{ login: 'Lycat0202' }],
  body: '**Bắt đầu:** 2026-12-03T08:00+07:00\n**Hạn:** 2026-12-03T20:00+07:00', ...o,
});
const kinds = (ops) => ops.map((o) => `${o.op}:${o.label ?? ''}`);

describe('decideDeadline (port deadlines.yml)', () => {
  it('Issue không có Hạn → không làm gì', () => {
    expect(decideDeadline(mk({ body: 'không có hạn' }), NOW, { po: 'Shine201194' })).toEqual([]);
  });
  it('còn nhiều thời gian → không làm gì', () => {
    expect(decideDeadline(mk(), NOW, { po: 'x' })).toEqual([]);
  });
  it('còn < 30% thời gian → gắn sap-het-han và nhắc người được giao một lần', () => {
    const now = new Date('2026-12-03T10:00:00Z'); // 17:00 VN, còn 3/12 giờ = 25%
    const ops = decideDeadline(mk(), now, { po: 'x' });
    expect(kinds(ops)).toEqual(['label:sap-het-han', 'comment:']);
    expect(ops[1].body).toMatch(/@Lycat0202/);
    expect(ops[1].body).toMatch(/3 giờ 0 phút/);
    expect(decideDeadline(mk({ labels: [{ name: 'sap-het-han' }] }), now, { po: 'x' })).toEqual([]);
  });
  it('quá hạn → gắn tre-han và hỏi lý do một lần', () => {
    const now = new Date('2026-12-03T13:30:00Z'); // 20:30 VN
    const ops = decideDeadline(mk(), now, { po: 'x' });
    expect(kinds(ops)).toEqual(['label:tre-han', 'comment:']);
    expect(ops[1].body).toMatch(/Quá hạn/);
    expect(decideDeadline(mk({ labels: [{ name: 'tre-han' }, { name: 'sap-het-han' }] }), now, { po: 'x' })).toEqual([]);
  });
  it('quá hạn hơn 1 giờ → báo PO một lần (nhãn bao-po)', () => {
    const now = new Date('2026-12-03T14:30:00Z'); // 21:30 VN, quá 1 giờ 30
    const ops = decideDeadline(mk({ labels: [{ name: 'tre-han' }] }), now, { po: 'Shine201194' });
    expect(kinds(ops)).toEqual(['po:', 'comment:', 'label:bao-po']);
    expect(ops[1].body).toMatch(/@Shine201194/);
    expect(ops[1].body).toMatch(/1 giờ 30 phút/);
  });
  it('dời hạn ra sau → gỡ tre-han và bao-po để kiểm lại từ đầu', () => {
    const ops = decideDeadline(mk({ labels: [{ name: 'tre-han' }, { name: 'bao-po' }] }), NOW, { po: 'x' });
    expect(kinds(ops)).toEqual(['unlabel:tre-han', 'unlabel:bao-po']);
  });
  it('hết ngưỡng 30% sau khi dời hạn → gỡ sap-het-han', () => {
    const ops = decideDeadline(mk({ labels: [{ name: 'sap-het-han' }] }), NOW, { po: 'x' });
    expect(kinds(ops)).toEqual(['unlabel:sap-het-han']);
  });
  it('Issue blocked / needs-po bị bỏ qua dù quá hạn', () => {
    const now = new Date('2026-12-03T16:00:00Z');
    expect(decideDeadline(mk({ labels: [{ name: 'blocked' }] }), now, { po: 'x' })).toEqual([]);
    expect(decideDeadline(mk({ labels: ['needs-po'] }), now, { po: 'x' })).toEqual([]);
  });
  it('Hạn không đọc được → bỏ qua; thiếu Bắt đầu → lấy giờ tạo Issue', () => {
    expect(decideDeadline(mk({ body: '**Hạn:** mai' }), NOW, { po: 'x' })).toEqual([]);
    const now = new Date('2026-12-03T13:30:00Z');
    expect(kinds(decideDeadline(mk({ body: '**Hạn:** 2026-12-03T20:00+07:00' }), now, { po: 'x' }))).toEqual(['label:tre-han', 'comment:']);
  });
  it('chưa giao ai thì ghi "chưa giao" trong báo PO', () => {
    const now = new Date('2026-12-03T14:30:00Z');
    const ops = decideDeadline(mk({ assignees: [], labels: ['tre-han'] }), now, { po: 'P' });
    expect(ops[1].body).toMatch(/chưa giao/);
  });
});
