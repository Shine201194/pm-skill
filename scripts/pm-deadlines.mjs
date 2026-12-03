#!/usr/bin/env node
// Nhắc hạn + nhắc dev hết việc / PR conflict; pm-tick gọi mỗi giờ (nhịp phút 15). Phần hạn là hàm thuần ở
// lib/deadlines.mjs, phần nhắc dev là scripts/nudge.sh (bash, không AI). Trễ hơn 1 giờ → `po_lines` cho báo cáo PO.
//   node scripts/pm-deadlines.mjs [--dry-run]
import { cliMain, isMain, rejectUnknownArgs } from './lib/cli.mjs';
import { DEADLINE_LABELS, decideDeadline } from './lib/deadlines.mjs';
import { createClient, REPO } from './lib/gh.mjs';
import { sh } from './lib/gate-test.mjs';
import { PM_ROOT } from './lib/paths.mjs';

const R = `repos/${REPO}`;
const PO = 'Shine201194';

export async function runDeadlines({ client = createClient(), now = new Date(), dryRun = false, runNudge = true } = {}) {
  const issues = (await client.getAll(`${R}/issues?state=open`, { maxPages: 5, softCap: true })).filter((i) => !i.pull_request);
  const applied = [];
  const poLines = [];
  if (!dryRun) {
    for (const l of DEADLINE_LABELS) await client.post(`${R}/labels`, l).catch(() => {}); // đã có thì thôi
  }
  const errors = [];
  for (const issue of issues) {
    const ops = decideDeadline(issue, now, { po: PO });
    // Dòng báo PO lấy TRƯỚC khi ghi GitHub: ghi lỗi giữa chừng vẫn báo được PO (review pm-skill#1).
    poLines.push(...ops.filter((o) => o.op === 'po').map((o) => o.line));
    try {
      for (const o of ops.filter((x) => x.op !== 'po')) {
        applied.push({ issue: issue.number, ...o });
        if (dryRun) continue;
        if (o.op === 'label') await client.post(`${R}/issues/${issue.number}/labels`, { 'labels[]': o.label });
        else if (o.op === 'unlabel') await client.del(`${R}/issues/${issue.number}/labels/${o.label}`).catch(() => {});
        else await client.post(`${R}/issues/${issue.number}/comments`, `${o.body}\n\n— PM (Claude)`);
      }
    } catch (e) {
      errors.push(`#${issue.number}: ${e?.message ?? e}`); // các thao tác còn lại của Issue này (vd. nhãn bao-po) để nhịp sau
    }
  }
  let nudge = null;
  if (runNudge) {
    const r = await sh('bash', ['scripts/nudge.sh'], { cwd: PM_ROOT, env: { R: REPO, PM_ACCOUNT: PO, DRY_RUN: dryRun ? '1' : '0' }, timeoutMs: 240_000 });
    nudge = { ok: r.code === 0, tail: r.tail.trim().split('\n').slice(-6) };
  }
  return { ok: !errors.length && (!nudge || nudge.ok), checked: issues.length, errors, ops: applied.map((a) => (a.op === 'comment' ? `#${a.issue} comment` : `#${a.issue} ${a.op} ${a.label}`)), po_lines: poLines, nudge };
}

if (isMain(import.meta.url)) await cliMain('pm-deadlines', () => { rejectUnknownArgs('pm-deadlines', process.argv.slice(2), ['--dry-run']); return runDeadlines({ dryRun: process.argv.includes('--dry-run') }); });
