// Dấu "đã mở phiên" / "đã archive" (D-032). Đăng SAU khi create_session / archive_session thành công (bằng
// scripts/pm-opened.mjs), nên phiên mở hỏng thì nhịp sau tự mở lại. Hàm thuần: không mạng, không đồng hồ.
import { PM_ACCOUNT } from './gate.mjs';
import { PmError } from './errors.mjs';

const SESSION = /^session_[A-Za-z0-9]+$/;
const SHA = /^[0-9a-f]{2,40}$/i;
const SPRINT = /^S\d+$/;
/** Phiên mở chưa đủ lâu thì chưa xét archive (verdict/tệp review có thể chưa kịp có). */
export const ARCHIVE_MIN_MINUTES = 15;

const must = (ok, what) => { if (!ok) throw new PmError(`Giá trị không hợp lệ: ${what}`); };

export function reviewOpenedMarkers({ pr, head, reviewer, session }) {
  must(/^[1-9]\d*$/.test(String(pr)), `--pr ${pr}`);
  must(SHA.test(String(head)), `--head ${head}`);
  must(['opus', 'sonnet'].includes(reviewer), `--reviewer ${reviewer}`);
  must(SESSION.test(String(session)), `--session ${session}`);
  return {
    pr: `<!-- pm-review-dispatch sha=${head} reviewer=${reviewer} session=${session} -->`,
    registry: `<!-- pm-session-open review pr=${Number(pr)} sha=${head} session=${session} -->`,
  };
}

export function conflictOpenedMarkers({ pr, head, session }) {
  must(/^[1-9]\d*$/.test(String(pr)), `--pr ${pr}`);
  must(SHA.test(String(head)), `--head ${head}`);
  must(SESSION.test(String(session)), `--session ${session}`);
  return {
    pr: `<!-- pm-conflict-dispatch sha=${head} session=${session} -->`,
    registry: `<!-- pm-session-open conflict pr=${Number(pr)} sha=${head} session=${session} -->`,
  };
}

/** Phiên Opus xem hình trước (PO 22/12): không phải review, không ra verdict. */
export function precheckOpenedMarkers({ pr, head, session }) {
  must(/^[1-9]\d*$/.test(String(pr)), `--pr ${pr}`);
  must(SHA.test(String(head)), `--head ${head}`);
  must(SESSION.test(String(session)), `--session ${session}`);
  return {
    pr: `<!-- pm-precheck-dispatch sha=${head} session=${session} -->`,
    registry: `<!-- pm-session-open precheck pr=${Number(pr)} sha=${head} session=${session} -->`,
  };
}

export function sprintOpenedMarker({ sprint, session }) {
  must(SPRINT.test(String(sprint)), `--sprint ${sprint}`);
  must(SESSION.test(String(session)), `--session ${session}`);
  return `<!-- pm-session-open sprint ${sprint} session=${session} -->`;
}

export function archivedMarker(session) {
  must(SESSION.test(String(session)), `--session ${session}`);
  return `<!-- pm-archived session=${session} -->`;
}

/** Dấu đã nhắn "làm tiếp" vào phiên kẹt (PO 09/12: hết hạn mức thì phiên việc không tự chạy lại). */
export function wokeMarker(session) {
  must(SESSION.test(String(session)), `--session ${session}`);
  return `<!-- pm-woke session=${session} -->`;
}
const WOKE_RE = /<!-- pm-woke session=(session_[A-Za-z0-9]+) -->/g;
/** Số lần đã nhắn từng phiên (chỉ tính bình luận của tài khoản PM). */
export function countWoke(comments) {
  const n = new Map();
  for (const c of comments ?? []) {
    if (c.user?.login !== PM_ACCOUNT) continue;
    for (const m of String(c.body ?? '').matchAll(WOKE_RE)) n.set(m[1], (n.get(m[1]) ?? 0) + 1);
  }
  return n;
}

const REVIEW_RE = /<!-- pm-session-open review pr=(\d+) sha=([0-9a-f]+) session=(session_[A-Za-z0-9]+) -->/gi;
const CONFLICT_RE = /<!-- pm-session-open conflict pr=(\d+) sha=([0-9a-f]+) session=(session_[A-Za-z0-9]+) -->/gi;
const PRECHECK_RE = /<!-- pm-session-open precheck pr=(\d+) sha=([0-9a-f]+) session=(session_[A-Za-z0-9]+) -->/gi;
const SPRINT_RE = /<!-- pm-session-open sprint (S\d+) session=(session_[A-Za-z0-9]+) -->/g;
const ARCHIVED_RE = /<!-- pm-archived session=(session_[A-Za-z0-9]+) -->/g;

/** Phiên đã mở (từ bình luận #47 của tài khoản PM), trừ phiên đã có dấu archived. */
export function parseOpened(comments) {
  const opened = [];
  const archived = new Set();
  for (const c of comments ?? []) {
    if (c.user?.login !== PM_ACCOUNT) continue;
    const body = String(c.body ?? '');
    const at = Date.parse(c.created_at);
    for (const m of body.matchAll(REVIEW_RE)) opened.push({ type: 'review', pr: Number(m[1]), head: m[2], session: m[3], at });
    for (const m of body.matchAll(CONFLICT_RE)) opened.push({ type: 'conflict', pr: Number(m[1]), head: m[2], session: m[3], at });
    for (const m of body.matchAll(PRECHECK_RE)) opened.push({ type: 'precheck', pr: Number(m[1]), head: m[2], session: m[3], at });
    for (const m of body.matchAll(SPRINT_RE)) opened.push({ type: 'sprint', sprint: m[1], session: m[2], at });
    for (const m of body.matchAll(ARCHIVED_RE)) archived.add(m[1]);
  }
  return opened.filter((o) => !archived.has(o.session));
}

const versionOf = (sprint) => `v0.${Number(sprint.slice(1)) + 1}`;

/**
 * Phiên review/mốc sprint đã xong việc → cần archive. `prDone(pr, head)`: PR đã đóng hoặc đã có verdict cho head.
 * PM trực vẫn phải kiểm get_session (không còn chạy) trước khi archive_session, rồi chạy `confirm`.
 */
export function archiveCandidates(opened, { now, prDone, reviewFileExists, conflictDone = () => false, precheckDone = () => false }) {
  const out = [];
  for (const o of opened) {
    if (now.getTime() - o.at < ARCHIVE_MIN_MINUTES * 60000) continue;
    let reason = null;
    if (o.type === 'review' && prDone(o.pr, o.head)) reason = `review PR #${o.pr} xong`;
    if (o.type === 'conflict' && conflictDone(o.pr, o.head)) reason = `gỡ conflict PR #${o.pr} xong`;
    if (o.type === 'precheck' && precheckDone(o.pr, o.head)) reason = `xem hình trước PR #${o.pr} xong`;
    if (o.type === 'sprint' && reviewFileExists(versionOf(o.sprint))) reason = `mốc sprint ${o.sprint} xong`;
    if (reason) out.push({ session: o.session, reason, confirm: `node scripts/pm-opened.mjs archived --session ${o.session}` });
  }
  return out;
}
