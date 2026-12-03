#!/usr/bin/env node
// Dựng sẵn bản tổng kết ngày (00:00→00:00 giờ VN), dưới 15 dòng. pm-tick gọi một lần mỗi ngày; PM trực in nguyên văn.
//   node scripts/pm-daily.mjs [--date YYYY-MM-DD] [--today]
//   (mặc định: ngày vừa kết thúc theo giờ VN; --today: từ 00:00 hôm nay tới giờ chạy)
// Lỗi: stderr "pm-daily: LỖI: ...", stdout {"ok":false,"error":...}, mã thoát 1.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { cliMain, isMain } from './lib/cli.mjs';
import { createClient, PmError, REPO } from './lib/gh.mjs';
import { fetchClosedPrs, fetchIssuesSince, fetchOpenIssues, fetchRegistryIssue } from './lib/github-data.mjs';
import { GAME_DIR } from './lib/paths.mjs';
import { parseRegistry } from './lib/registry-doc.mjs';
import { classifyClosed, parseSprints, personName, TRACKING_ISSUES } from './lib/report.mjs';
import { formatVnShort, vnDayKey, vnDayRange, vnYear } from './lib/time.mjs';

const MAX_LINES = 14;
const SHOW_PRS = 4;
const short = (s, n = 60) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const labels = (i) => (i.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));
const within = (t, a, b) => Boolean(t) && new Date(t) >= a && new Date(t) < b;
const hhmm = (d) => formatVnShort(d).slice(6);

export async function runDaily({
  client = createClient(), now = new Date(), date, today = false, readFile: read = (p) => readFile(`${GAME_DIR}${p}`, 'utf8'),
} = {}) {
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PmError(`--date phải có dạng YYYY-MM-DD, nhận: ${date}`);
  const dayKey = date ?? vnDayKey(today ? now : new Date(now.getTime() - 24 * 3600 * 1000));
  const [start, dayEnd] = vnDayRange(dayKey);
  const end = today && dayEnd > now ? now : dayEnd;
  const partial = end < dayEnd;
  const [y, m, d] = dayKey.split('-');

  const sprintsMd = await read('docs/SPRINTS.md').catch((e) => { throw new PmError(`Không đọc được docs/SPRINTS.md: ${e.message}`); });
  const [regIssue, issues, closedPrs, openPrs, openIssues] = await Promise.all([
    fetchRegistryIssue(client),
    fetchIssuesSince(client, start),
    fetchClosedPrs(client),
    client.getAll(`repos/${REPO}/pulls?state=open`),
    fetchOpenIssues(client),
  ]);
  const reg = parseRegistry(regIssue?.body);

  const real = issues.filter((i) => !i.pull_request && !TRACKING_ISSUES.has(i.number));
  const mergedPrs = closedPrs.filter((p) => within(p.merged_at, start, end)).sort((a, b) => a.number - b.number);
  const created = real.filter((i) => within(i.created_at, start, end));
  const closed = real.filter((i) => i.state === 'closed' && within(i.closed_at, start, end)).map((i) => ({ i, c: classifyClosed(i, closedPrs) }));
  const done = closed.filter((x) => x.c.done);
  const byPerson = { Lucat: 0, Lycat: 0, PM: 0 };
  for (const x of done) byPerson[x.c.who in byPerson ? x.c.who : 'PM'] += 1;

  const drafts = openPrs.filter((p) => p.draft).length;
  const prList = mergedPrs.slice(0, SHOW_PRS).map((p) => `#${p.number} ${short(p.title)} (${personName(p.user?.login)})`).join('; ');
  const more = mergedPrs.length > SHOW_PRS ? ` (+${mergedPrs.length - SHOW_PRS} nữa)` : '';

  const sprints = parseSprints(sprintsMd, vnYear(now));
  const cur = sprints.find((s) => s.start <= now && now < s.end);
  const next = sprints.find((s) => s.start > now);
  const sprintLine = cur
    ? `🏁 Sprint ${cur.name}: kết thúc ${formatVnShort(cur.end)} (còn ${Math.max(0, Math.round((cur.end - now) / 3600000))} giờ)`
    : next ? `🏁 Chưa có sprint đang chạy; ${next.name} bắt đầu ${formatVnShort(next.start)}` : '🏁 Hết lịch sprint trong docs/SPRINTS.md';

  const po = openIssues.filter((i) => labels(i).includes('needs-po')).map((i) => i.number).sort((a, b) => a - b);
  const poText = po.length ? `${po.slice(0, 6).map((n) => `#${n}`).join(', ')}${po.length > 6 ? ` (+${po.length - 6} nữa)` : ''}` : 'không có';

  const lines = [
    `📅 Tổng kết ngày ${d}/${m}/${y} (00:00→${partial ? `${hhmm(end)} giờ VN, chưa hết ngày` : '24:00 giờ VN'})`,
    `✅ PR đã merge: ${mergedPrs.length}${prList ? ` — ${prList}${more}` : ''}`,
    `📌 Issue: tạo ${created.length} · xong ${done.length} · đóng không làm ${closed.length - done.length}`,
    `👥 Việc xong theo người: Lucat ${byPerson.Lucat} · Lycat ${byPerson.Lycat} · PM ${byPerson.PM}`,
    `🔄 PR đang mở: ${openPrs.length}${drafts ? ` (nháp: ${drafts})` : ''} — trạng thái từng PR ở báo cáo nhịp 30 phút`,
    `🤖 Phiên PM đang mở: ${reg.rows.length}`,
    sprintLine,
    `🙋 Cần PO quyết: ${poText}`,
  ];
  if (lines.length > MAX_LINES) throw new PmError('Bản tổng kết vượt quá số dòng cho phép'); // không bao giờ xảy ra; chặn hồi quy
  return { ok: true, lines };
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { date: { type: 'string' }, today: { type: 'boolean' } }, strict: false });
  await cliMain('pm-daily', async () => (await runDaily({ date: values.date, today: values.today })).lines.join('\n'));
}
