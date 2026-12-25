#!/usr/bin/env node
// "Tình hình" cho bàn giao phiên, đọc thẳng GitHub (chỉ đọc, 0 token để dựng):
//   node scripts/pm-handover.mjs      → markdown: phiên trong sổ #47, PR đang mở và việc đang chờ, Issue, cần PO, Hỏi PM, PR vừa merge
// Phiên PM chat MỚI tự chạy ở lượt đầu (và sau mỗi lần nén ngữ cảnh), nên phiên cũ chỉ viết thứ GitHub không có: quyết định,
// lời hứa với PO, luật tạm, việc kế tiếp. Lỗi API: không in bản thiếu; stdout {"ok":false,"error":...}, mã thoát 1.
import { cliMain, isMain, rejectUnknownArgs } from './lib/cli.mjs';
import { DEVS, devVerdictFor } from './lib/gate.mjs';
import { runGate } from './lib/gate-run.mjs';
import { createClient, REPO } from './lib/gh.mjs';
import { fetchClosedPrs, fetchOpenIssues, fetchRegistryIssue } from './lib/github-data.mjs';
import { unansweredQuestions } from './lib/questions.mjs';
import { parseRegistry } from './lib/registry-doc.mjs';
import { personName, TRACKING_ISSUES } from './lib/report.mjs';
import { formatVnShort } from './lib/time.mjs';
import { priorityRank } from './pm-scan.mjs';

const R = `repos/${REPO}`;
const DAY_MS = 24 * 3600 * 1000;
const QUESTION_DAYS = 3;
const MAX_ITEMS = 50;
const MAX_MERGED = 15;
const MAX_TITLE = 110;
/** Nhãn đổi cách xử lý Issue; nhãn phân loại (task, ui, core...) không in. */
const NOTABLE_LABELS = new Set(['blocked', 'needs-po', 'duet', 'pm-viec', 'chay-mot-minh', 'tre-han', 'bao-po']);

const short = (s) => (String(s).length > MAX_TITLE ? `${String(s).slice(0, MAX_TITLE - 1)}…` : String(s));
const labels = (i) => (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
const sha7 = (s) => String(s ?? '').slice(0, 7);
const joined = (...parts) => `- ${parts.filter(Boolean).join(' · ')}`;

function section(title, items, max = MAX_ITEMS) {
  const shown = items.slice(0, max);
  const more = items.length > max ? [`(+${items.length - max} nữa, xem GitHub)`] : [];
  return ['', `## ${title} (${items.length})`, ...(items.length ? [...shown, ...more] : ['không có'])];
}

const prHead = (p, note = '') => `#${p.number} ${personName(p.user?.login)}${note}: ${short(p.title)}`;

/** PR vào main: lý do lấy đúng của cổng merge. PR vào nhánh khác (cổng không xét): DUYỆT của dev còn lại trên head hiện tại. */
async function prLines(client, prs, gate) {
  const reasons = new Map([...gate.actions, ...gate.waiting].map((x) => [x.pr, x.reason]));
  const byBase = new Map();
  for (const p of prs) {
    const base = p.base?.ref ?? 'main';
    byBase.set(base, [...(byBase.get(base) ?? []), p]);
  }
  const status = async (p, base) => {
    if (base === 'main') return p.draft ? '' : reasons.get(p.number) ?? 'cổng chưa xét';
    const comments = await client.getAll(`${R}/issues/${p.number}/comments`, { maxPages: 5, softCap: true });
    const verdict = devVerdictFor({ headSha: p.head?.sha, comments }, DEVS.filter((d) => d !== p.user?.login));
    if (verdict) return `DUYỆT: ${verdict.result === 'PASS' ? 'ĐẠT' : 'CẦN SỬA'}`;
    return DEVS.includes(p.user?.login) ? 'chưa có DUYỆT trên head này' : '';
  };
  const bases = [...byBase.keys()].sort((a, b) => (b === 'main') - (a === 'main') || a.localeCompare(b));
  const groups = await Promise.all(bases.map(async (base) => [
    `Vào ${base}:`,
    ...await Promise.all(byBase.get(base).sort((a, b) => a.number - b.number).map(async (p) => joined(prHead(p, p.draft ? ' (nháp)' : ''), await status(p, base), sha7(p.head?.sha)))),
  ]));
  return groups.flat();
}

function registryLines({ fixed, rows }) {
  return [
    '', '## Phiên (sổ #47)',
    joined(`PM trực: ${fixed.pmTruc.session}`, `PM chat: ${fixed.pmChat.session}`, `Khởi tạo: ${fixed.khoiTao?.session ?? 'chưa có'}`),
    `- Chờ archive: ${fixed.pendingArchive.join(', ') || 'không có'}`,
    ...(rows.length ? rows.map((r) => joined(`#${r.issue}: ${r.session}`, `mở ${r.openedAt}`, `PR ${r.pr}`, r.status)) : ['- Phiên việc: không có']),
  ];
}

export async function runHandover({ client = createClient(), now = new Date() } = {}) {
  const since = encodeURIComponent(new Date(now.getTime() - QUESTION_DAYS * DAY_MS).toISOString());
  const [registryIssue, gate, openPrs, openIssues, closedPrs, comments] = await Promise.all([
    fetchRegistryIssue(client),
    runGate({ client, now }),
    client.getAll(`${R}/pulls?state=open`),
    fetchOpenIssues(client),
    fetchClosedPrs(client),
    client.getAll(`${R}/issues/comments?since=${since}&sort=created&direction=asc`, { maxPages: 10 }),
  ]);
  const byPriority = (a, b) => priorityRank(a) - priorityRank(b) || a.number - b.number;
  const issues = openIssues.filter((i) => !i.pull_request && !TRACKING_ISSUES.has(i.number)).sort(byPriority);
  const people = (i) => [...new Set((i.assignees ?? []).map((a) => personName(a.login)))].join(' + ') || 'chưa giao';
  const merged = closedPrs.filter((p) => p.merged_at && now - new Date(p.merged_at) < DAY_MS);
  const prs = await prLines(client, openPrs, gate);

  return [
    `# Tình hình Vườn Nhỏ, ${formatVnShort(now)} (giờ VN, đọc từ GitHub)`,
    `main: ${sha7(gate.main)}`,
    ...registryLines(parseRegistry(registryIssue?.body)),
    '', `## PR đang mở (${openPrs.length})`, ...(prs.length ? prs : ['không có']),
    ...section('Issue đang mở', issues.map((i) => joined(`#${i.number} ${short(i.title)}`, people(i), labels(i).filter((l) => NOTABLE_LABELS.has(l)).join(', ')))),
    ...section('Cần PO quyết', openIssues.filter((i) => labels(i).includes('needs-po')).map((i) => joined(`#${i.number} ${short(i.title)}`))),
    ...section('Hỏi PM chưa trả lời', unansweredQuestions(comments).map((q) => joined(`#${q.issue} ${q.author}: ${q.text}`, formatVnShort(new Date(q.at))))),
    ...section('PR đã merge 24 giờ qua', merged.map((p) => joined(prHead(p), (p.base?.ref ?? 'main') === 'main' ? '' : `vào ${p.base.ref}`, formatVnShort(new Date(p.merged_at)))), MAX_MERGED),
  ].join('\n');
}

if (isMain(import.meta.url)) {
  await cliMain('pm-handover', () => {
    rejectUnknownArgs('pm-handover', process.argv.slice(2), []);
    return runHandover();
  });
}
