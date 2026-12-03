// Logic thuần (không mạng, không đọc file) cho pm-scan / pm-daily: archive phiên việc, Issue đã xong, sprint, needs-po.
import { PmError } from './errors.mjs';
import { REPO } from './gh.mjs';
import { parseVnTime } from './time.mjs';

/** Issue sổ phiên (#47): không tính là việc. */
export const TRACKING_ISSUES = new Set([47]);
const PEOPLE = { luthecat0202: 'Lucat', lycat0202: 'Lycat' };

export const personName = (login) => PEOPLE[String(login ?? '').toLowerCase()] ?? 'PM';
const labelNames = (i) => (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
const hasLabel = (i, name) => labelNames(i).includes(name);

/** PR đã merge có đóng Issue `n`: từ khóa Closes/Fixes/Resolves #n trong body, hoặc nhánh `<login>/<n>-...`. */
export function findPrFor(n, prs) {
  const kw = new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s*:?\\s+#${n}(?!\\d)`, 'i');
  const branch = new RegExp(`/${n}-`);
  return prs.find((p) => kw.test(p.body ?? '') || branch.test(p.head?.ref ?? ''));
}

export const findMergedPrFor = (n, prs) => findPrFor(n, prs.filter((p) => p.merged_at));

function assigneeText(i) {
  const names = (i.assignees ?? []).map((a) => personName(a.login));
  if (names.length) return [...new Set(names)].join(' + ');
  return hasLabel(i, 'pm-viec') ? 'PM' : 'dev chưa gán';
}

/** Issue đã đóng: xong (do ai) hay không làm. PR merge có `Closes #n` thắng; không PR thì người được giao, mặc định PM. */
export function classifyClosed(i, prs) {
  const merged = findMergedPrFor(i.number, prs);
  if (merged) return { done: true, who: personName(merged.user?.login) };
  if (i.state_reason === 'not_planned' || i.state_reason === 'duplicate') return { done: false };
  return { done: true, who: (i.assignees ?? []).length ? assigneeText(i) : 'PM' };
}

/** Phiên việc cần archive: PR đã merge (kể cả hàng sổ là chính PR được PM nhận lại), hoặc Issue/PR đóng không merge. */
export function decideArchive(row, { issue, prs }) {
  if (issue?.pull_request?.merged_at) return { issue: row.issue, session: row.session, pr: `#${row.issue} (merged)`, reason: 'merged' };
  const rowPr = /#(\d+)/.exec(row.pr ?? '')?.[1];
  const merged = (rowPr && prs.find((p) => String(p.number) === rowPr && p.merged_at)) || findMergedPrFor(row.issue, prs);
  if (merged) return { issue: row.issue, session: row.session, pr: `#${merged.number} (merged)`, reason: 'merged' };
  if (issue?.state === 'closed') return { issue: row.issue, session: row.session, pr: '— (đóng không merge)', reason: 'closed_no_merge' };
  return null;
}

/** Bảng sprint trong docs/SPRINTS.md: `| S1 | M1 | 02/12 09:00 → 03/12 09:00 | mục tiêu |`. */
export function parseSprints(md, year) {
  const re = /^\|\s*S(\d+)\s*\|[^|]*\|\s*(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})\s*(?:→|->)\s*(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})\s*\|\s*([^|]*?)\s*\|/;
  const out = [];
  for (const line of md.split(/\r?\n/)) {
    const m = re.exec(line);
    if (!m) continue;
    const t = (d, mo, h, mi) => parseVnTime(`${year}-${mo}-${d}T${h}:${mi}:00+07:00`);
    out.push({ name: `S${m[1]}`, version: `v0.${Number(m[1]) + 1}`, start: t(m[2], m[3], m[4], m[5]), end: t(m[6], m[7], m[8], m[9]), goal: m[10] });
  }
  if (!out.length) throw new PmError('Không đọc được bảng sprint trong docs/SPRINTS.md');
  return out;
}

export const sprintsDueForReview = (sprints, now, hasReviewFile) => sprints.filter((s) => s.end <= now && !hasReviewFile(s.version));

export const PO_REMIND_HOURS = 4;

/**
 * Issue/PR nhãn needs-po cần báo PO: chưa báo, hoặc báo đã ≥ 4 giờ mà vẫn chưa quyết.
 * `po_clear`: số đã ghi trong #47 nhưng hết nhãn (đã quyết) → xóa mốc.
 */
export function poNotices({ openIssues, poNotified, now }) {
  const last = new Map(poNotified.map((x) => [x.number, x.at]));
  const items = openIssues.filter((i) => hasLabel(i, 'needs-po')).sort((a, b) => a.number - b.number);
  const needsPo = items.map((i) => {
    const kind = i.pull_request ? 'pr' : 'issue';
    let notify = true;
    try {
      if (last.has(i.number)) notify = now - parseVnTime(last.get(i.number)) >= PO_REMIND_HOURS * 3600 * 1000;
    } catch { /* mốc hỏng: coi như chưa báo */ }
    const url = i.html_url ?? `https://github.com/${REPO}/${kind === 'pr' ? 'pull' : 'issues'}/${i.number}`;
    return { number: i.number, title: String(i.title).slice(0, 90), kind, notify, line: `Cần anh quyết: #${i.number} ${i.title} — ${url}` };
  });
  const live = new Set(items.map((i) => i.number));
  return { needs_po: needsPo, po_clear: poNotified.map((x) => x.number).filter((n) => !live.has(n)) };
}
