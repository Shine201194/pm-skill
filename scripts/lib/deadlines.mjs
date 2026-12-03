// Nhắc hạn (D-014), port từ deadlines.yml (Issue #78). Hàm thuần: Issue + giờ hiện tại → danh sách thao tác.
//   còn < 30% thời gian → nhắc người được giao một lần (nhãn sap-het-han)
//   quá hạn            → hỏi lý do (nhãn tre-han)
//   quá hạn > 1 giờ    → báo PO một lần (nhãn bao-po)
// Dời hạn ra sau thì gỡ nhãn để kiểm lại từ đầu.
import { formatVnShort, parseVnTime } from './time.mjs';

export const REMIND_RATIO = 0.3;
export const REPORT_AFTER_MIN = 60;
const names = (i) => (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
const field = (body, key) => new RegExp(`\\*\\*${key}:\\*\\*\\s*([0-9T:+\\-Z ]+)`, 'u').exec(body ?? '')?.[1]?.trim();
const safeTime = (s) => { try { return parseVnTime(s); } catch { return null; } };
const dur = (sec) => { const m = Math.floor(sec / 60); return m >= 60 ? `${Math.floor(m / 60)} giờ ${m % 60} phút` : `${m} phút`; };

export const DEADLINE_LABELS = [
  { name: 'sap-het-han', color: 'F2A65A', description: 'Còn dưới 30% thời gian' },
  { name: 'tre-han', color: 'D9534F', description: 'Quá hạn' },
  { name: 'bao-po', color: '6D4C41', description: 'Đã báo PO vì quá hạn hơn 1 giờ' },
];

/** → [{op:'label'|'unlabel', label} | {op:'comment', body}] */
export function decideDeadline(issue, now, { po }) {
  const dueS = field(issue.body, 'Hạn');
  const due = dueS && safeTime(dueS);
  if (!due) return [];
  const has = new Set(names(issue));
  if (has.has('blocked') || has.has('needs-po')) return [];
  const start = safeTime(field(issue.body, 'Bắt đầu')) ?? new Date(issue.created_at);
  const who = (issue.assignees ?? []).map((a) => `@${a.login}`);
  const at = who.length ? ` ${who.join(' ')}` : '';
  const total = (due - start) / 1000;
  const left = (due - now) / 1000;
  const ops = [];
  const add = (l) => { ops.push({ op: 'label', label: l }); has.add(l); };
  const rm = (l) => { if (has.has(l)) { ops.push({ op: 'unlabel', label: l }); has.delete(l); } };
  const say = (body) => ops.push({ op: 'comment', body });

  if (left > 0) {
    rm('tre-han'); rm('bao-po');
    if (total > 0 && left < total * REMIND_RATIO) {
      if (!has.has('sap-het-han')) {
        add('sap-het-han');
        say(`⏰ Nhắc hạn:${at} còn **${dur(left)}** (hạn ${formatVnShort(due)}, dưới 30% thời gian). Nếu không kịp, bình luận ngay lý do và phần còn lại để PM điều chỉnh.`);
      }
    } else rm('sap-het-han');
    return ops;
  }
  const over = -left;
  if (!has.has('tre-han')) {
    add('tre-han');
    say(`🔴 Quá hạn:${at} task đã quá hạn (hạn ${formatVnShort(due)}). Trả lời trong Issue này: (1) lý do, (2) phần đã xong và phần còn lại, (3) cần bao lâu nữa. PM sẽ chia nhỏ task hoặc chuyển người.`);
  }
  if (over >= REPORT_AFTER_MIN * 60 && !has.has('bao-po')) {
    // Thứ tự: dòng báo PO → bình luận → nhãn bao-po SAU CÙNG; ghi lỗi giữa chừng thì chưa có nhãn, nhịp sau báo lại.
    ops.push({ op: 'po', line: `Cần anh: #${issue.number} ${issue.title} quá hạn ${dur(over)} (hạn ${formatVnShort(due)}, người làm:${at || ' chưa giao'})` });
    say(`📣 Đã báo PO @${po}: **#${issue.number} ${issue.title}** quá hạn **${dur(over)}** (hạn ${formatVnShort(due)}, người làm:${at || ' chưa giao'}). PO quyết chia nhỏ, chuyển người hay dời hạn; người làm trả lời 3 ý ở trên.`);
    add('bao-po');
  }
  return ops;
}
