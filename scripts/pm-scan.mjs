#!/usr/bin/env node
// Quét phần sổ sách cho pm-tick (phiên PM trực, D-031/D-032), in JSON gọn:
//   node scripts/pm-scan.mjs [--pretty]
// → {ok, scanned_at, archive, fixed_archive, needs_session, needs_po, po_clear, sprint_review_due, assign_work}
// Lỗi (API, #47 hỏng, thiếu SPRINTS.md...): stderr "pm-scan: LỖI: ...", stdout {"ok":false,"error":...}, mã thoát 1.
// PR đang mở do cổng merge (pm-gate) xét; scan không đọc PR chi tiết.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { cliMain, isMain } from './lib/cli.mjs';
import { createClient, PmError, REPO } from './lib/gh.mjs';
import { fetchClosedPrs, fetchIssue, fetchOpenIssues, fetchRegistryIssue } from './lib/github-data.mjs';
import { GAME_DIR } from './lib/paths.mjs';
import { parseRegistry } from './lib/registry-doc.mjs';
import { decideArchive, parseSprints, poNotices, sprintsDueForReview, TRACKING_ISSUES } from './lib/report.mjs';
import { formatVnIso, vnYear } from './lib/time.mjs';

/** Tối đa số phiên việc (pm-viec) mở cùng lúc. */
export const MAX_SESSIONS = 3;
export const SOLO_LABEL = 'chay-mot-minh';
// 19/12: chọn việc theo mức [P0]/[P1]/[P2] trong tiêu đề rồi mới tới số Issue (trước đây theo số: #266 P1 mở trước, chặn #282 P0 chạy một mình).
// Không ghi mức → xếp sau P2.
export const priorityRank = (i) => { const m = /\[P([0-2])\]/.exec(i.title ?? ''); return m ? Number(m[1]) : 3; };
/** Số Issue trong dòng `**Phụ thuộc:** #a, #b` của mô tả Issue ("—" hay không có dòng → không phụ thuộc). */
export const issueDeps = (i) => { const m = /\*\*Phụ thuộc:\*\*([^\n]*)/.exec(String(i.body ?? '')); return m ? [...m[1].matchAll(/#(\d+)/g)].map((x) => Number(x[1])) : []; };

const short = (s, n = 90) => (String(s ?? '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s ?? ''));
const labels = (i) => (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));

export async function runScan({
  client = createClient(), now = new Date(), readFile: read = (p) => readFile(`${GAME_DIR}${p}`, 'utf8'), fileExists = (p) => existsSync(`${GAME_DIR}${p}`),
} = {}) {
  const regIssue = await fetchRegistryIssue(client);
  const reg = parseRegistry(regIssue?.body);
  const sprintsMd = await read('docs/SPRINTS.md').catch((e) => { throw new PmError(`Không đọc được docs/SPRINTS.md: ${e.message}`); });

  const [openIssues, closedPrs, openPrsRaw, rowIssues] = await Promise.all([
    fetchOpenIssues(client),
    fetchClosedPrs(client),
    client.getAll(`repos/${REPO}/pulls?state=open`),
    Promise.all(reg.rows.map((r) => fetchIssue(client, r.issue))),
  ]);

  // Phiên việc cần archive (PR đã merge, hoặc Issue/PR đóng không merge)
  const archive = reg.rows.map((row, i) => decideArchive(row, { issue: rowIssues[i], prs: closedPrs })).filter(Boolean);

  // Issue pm-viec chưa có phiên, và PR dev PM đã nhận lại (nhãn pm-viec trên PR, D-025): mở phiên việc khi còn chỗ.
  const hasRow = new Set(reg.rows.map((r) => r.issue));
  const inHistory = new Set(reg.history.map((h) => h.issue));
  // Dòng chờ archive vẫn giữ chỗ tới khi PM trực xóa dòng sổ (phiên có thể còn chạy): không vượt MAX_SESSIONS.
  let free = MAX_SESSIONS - reg.rows.length;
  // PO 17/12: việc cần chính xác tuyệt đối (nhãn `chay-mot-minh`) chạy một mình: chỉ mở khi không còn phiên việc nào, và khi
  // nó đang chạy thì không mở thêm. Issue có dòng "**Phụ thuộc:** #a, #b" chỉ mở khi mọi Issue đó đã đóng.
  const openNums = new Set(openIssues.map((i) => i.number));
  let soloRunning = rowIssues.some((i) => i && labels(i).includes(SOLO_LABEL));
  let busy = reg.rows.length > 0;
  const needsSession = openIssues
    .filter((i) => !TRACKING_ISSUES.has(i.number) && !hasRow.has(i.number) && labels(i).includes('pm-viec'))
    .sort((a, b) => priorityRank(a) - priorityRank(b) || a.number - b.number)
    .map((i) => {
      const solo = labels(i).includes(SOLO_LABEL);
      let blocked = null;
      if (issueDeps(i).some((n) => openNums.has(n))) blocked = 'deps';
      else if (soloRunning || (solo && busy)) blocked = 'solo';
      else if (free <= 0) blocked = 'full';
      const canStart = !blocked;
      if (canStart) { free--; busy = true; if (solo) soloRunning = true; }
      return {
        number: i.number, kind: i.pull_request ? 'pr' : 'issue', title: short(i.title), can_start: canStart,
        ...(blocked ? { blocked } : {}), ...(inHistory.has(i.number) ? { in_history: true } : {}),
      };
    });

  const { needs_po: needsPo, po_clear: poClear } = poNotices({ openIssues, poNotified: reg.poNotified, now });

  // Sprint vừa kết thúc chưa có docs/reviews/v0.N.md
  const sprints = parseSprints(sprintsMd, vnYear(now));
  const sprintDue = sprintsDueForReview(sprints, now, (v) => fileExists(`docs/reviews/${v}.md`)).map((s) => {
    const hasPr = openPrsRaw.some((p) => new RegExp(`\\b${s.version.replace('.', '\\.')}\\b`).test(`${p.title} ${p.head?.ref ?? ''}`));
    return { sprint: s.name, version: s.version, has_pr: hasPr };
  });

  // scripts/nudge.sh gắn nhãn này lên #47 khi dev hết việc và không còn Issue `task` chưa ai nhận
  const assignWork = labels(regIssue ?? {}).includes('can-giao-viec');

  return {
    ok: true,
    scanned_at: formatVnIso(now),
    archive,
    // Phiên cố định cũ (PM chat, PM trực, Khởi tạo) chờ archive (không bao giờ là phiên cố định hiện tại)
    fixed_archive: reg.fixed.pendingArchive
      .filter((x) => x !== reg.fixed.pmChat.session && x !== reg.fixed.pmTruc.session && x !== reg.fixed.khoiTao?.session)
      .map((session) => ({ role: 'fixed', session })),
    needs_session: needsSession,
    needs_po: needsPo,
    po_clear: poClear,
    sprint_review_due: sprintDue,
    assign_work: assignWork,
  };
}

if (isMain(import.meta.url)) {
  const pretty = process.argv.includes('--pretty');
  await cliMain('pm-scan', async () => {
    const out = await runScan();
    return pretty ? JSON.stringify(out, null, 2) : out;
  });
}
