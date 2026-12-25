// Phần có I/O của cổng merge (Issue #78): đọc GitHub, chạy decideGate, thực thi merge / nhắc conflict.
// Phần chạy test (worktree, npm, Playwright) nằm ở gate-test.mjs.
import { PmError, REPO, RULE_REPORT_ISSUE } from './gh.mjs';
import { assetCheckMarker, CODE_PATHS, decideGate, hasMarker, needsAssetCheck, parseMarkers, pkgScriptsOnly, reviewEffort, RULE_PATHS } from './gate.mjs';
import { failedTests } from './gate-test.mjs';

const R = `repos/${REPO}`;

/**
 * Lịch sử happy-farm viết lại ngày 25/12/2026 để bỏ ảnh cũ (216 MB → 34 MB). Đây là commit GỐC của lịch sử cũ: nhánh nào
 * chứa nó (đẩy từ bản clone cũ, hoặc merge hai lịch sử) làm ảnh cũ quay lại repo chừng nào nhánh còn, nên cổng không nhận
 * và nhắc tác giả làm lại, xóa nhánh.
 */
const OLD_ROOT = '6fba3437345e5438b4a929cef425b6dd50ad988d';

/** true: có lịch sử cũ; false: sạch (GitHub trả 404, không chung gốc); 'unknown': GitHub lỗi, không đoán. */
async function hasOldHistory(client, headSha) {
  try {
    const r = await client.get(`${R}/compare/${OLD_ROOT}...${headSha}?per_page=1`);
    return ['ahead', 'identical'].includes(r?.status) ? true : 'unknown';
  } catch (e) {
    return /HTTP 404/.test(e?.message ?? '') ? false : 'unknown';
  }
}

async function loadPr(client, p) {
  const n = p.number;
  const [detail, files, comments, reviews] = await Promise.all([
    client.get(`${R}/pulls/${n}`),
    client.getAll(`${R}/pulls/${n}/files`, { maxPages: 3, softCap: true }),
    client.getAll(`${R}/issues/${n}/comments`, { maxPages: 5, softCap: true }),
    client.getAll(`${R}/pulls/${n}/reviews`, { maxPages: 3, softCap: true }),
  ]);
  const oldHistory = await hasOldHistory(client, detail?.head?.sha ?? p.head?.sha);
  const names = [...new Set(files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean).map(String))];
  // 19/12: package.json chỉ đổi "scripts" thì không phải đổi dependency (decideGate cho test). Đọc lỗi → false (vẫn chờ PM).
  let pkgScriptsOnlyFlag;
  if (names.includes('package.json')) {
    const read = async (ref) => {
      const f = await client.get(`${R}/contents/package.json?ref=${ref}`);
      return f?.encoding === 'base64' ? Buffer.from(String(f.content ?? ''), 'base64').toString('utf8') : undefined;
    };
    const baseSha = detail?.base?.sha;
    const headSha = detail?.head?.sha ?? p.head?.sha;
    pkgScriptsOnlyFlag = baseSha && headSha
      ? await Promise.all([read(baseSha), read(headSha)]).then(([b, h]) => pkgScriptsOnly(b, h)).catch(() => false)
      : false;
  }
  return {
    labels: (detail?.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)),
    fileStats: files.map((f) => ({ filename: f.filename, additions: f.additions ?? 0, deletions: f.deletions ?? 0 })),
    number: n, title: detail?.title ?? p.title ?? '', author: detail?.user?.login ?? p.user?.login,
    headRef: detail?.head?.ref ?? p.head?.ref, headSha: detail?.head?.sha ?? p.head?.sha, draft: Boolean(detail?.draft ?? p.draft),
    mergeableState: detail?.mergeable_state ?? 'unknown', body: detail?.body ?? p.body ?? '', createdAt: detail?.created_at ?? p.created_at,
    // File đổi tên: tính cả tên cũ, không thì chuyển `src/core/data/x.ts` thành `docs/x.md` sẽ lọt như tài liệu (Opus review #79).
    files: names,
    filesIncomplete: Number.isInteger(detail?.changed_files) && files.length < detail.changed_files,
    comments, reviews, oldHistory,
    ...(pkgScriptsOnlyFlag === undefined ? {} : { pkgScriptsOnly: pkgScriptsOnlyFlag }),
  };
}

/** Đọc `main` và mọi PR mở nhắm vào main (kèm file, bình luận, review). `only` = số PR cần đọc (mặc định tất cả). */
export async function collectGateInput(client, { only } = {}) {
  const [ref, open] = await Promise.all([client.get(`${R}/git/ref/heads/main`), client.getAll(`${R}/pulls?state=open`)]);
  const mainSha = ref?.object?.sha;
  if (!mainSha) throw new PmError('Không đọc được commit hiện tại của main');
  const picked = open.filter((p) => (p.base?.ref ?? 'main') === 'main' && (only === undefined || p.number === only));
  const prs = await Promise.all(picked.map((p) => loadPr(client, p)));
  return { mainSha, prs };
}

/** Tài liệu thuần cho việc giữ kết quả test: `docs/` hoặc `*.md`, không phải asset hay code. */
const PURE_DOCS = (f) => /^docs\/|\.md$/.test(f) && !CODE_PATHS.test(f) && !/^public\//.test(f);

/** Các main cũ (base của pm-test PASS) mà từ đó tới main hiện tại chỉ đổi tài liệu (PO 09/12). Lỗi API → coi như có đổi code. */
async function docsOnlyBases(client, prs, mainSha) {
  const bases = new Set(prs.flatMap((p) => parseMarkers(p.comments).tests.filter((t) => t.sha === p.headSha && t.result === 'PASS' && t.base !== mainSha).map((t) => t.base)));
  const out = new Set();
  await Promise.all([...bases].map(async (b) => {
    try {
      const cmp = await client.get(`${R}/compare/${b}...${mainSha}`);
      // Tính cả tên cũ của file đổi tên (review #28: git mv src/x.ts docs/x.md); chỉ nhận khi main đi thẳng tiếp từ base.
      const files = (cmp?.files ?? []).flatMap((f) => [f.filename, f.previous_filename].filter(Boolean).map(String));
      if (cmp?.status === 'ahead' && files.length && (cmp.files ?? []).length < 300 && files.every(PURE_DOCS)) out.add(b);
    } catch { /* không so được: test lại như cũ */ }
  }));
  return out;
}

/** Head này đã đỏ (hoặc xung đột) khi test gộp: các lượt sau test riêng để tìm ra PR gây lỗi. */
export const batchFailedMarker = (head) => `<!-- pm-batch-failed sha=${head} -->`;
/** PR chỉ còn thiếu đúng pm-test trên main hiện tại: đủ điều kiện vào nhóm test gộp. */
const batchable = (p, d, ctx) => d.action === 'test' && hasMarker(p.comments, batchFailedMarker(p.headSha)) === -Infinity
  && decideGate(p, { ...ctx, assumeTested: true }).action === 'merge';

/** In JSON: `actions` (trừ wait) cũ nhất trước, `waiting`, `batch` (số PR có thể test gộp). */
export async function runGate({ client, now = new Date() }) {
  const { mainSha, prs } = await collectGateInput(client);
  const same = await docsOnlyBases(client, prs, mainSha);
  const decided = prs.map((p) => ({ p, d: decideGate(p, { mainSha, now, docsOnlyBases: same }) }));
  decided.sort((a, b) => new Date(a.p.createdAt) - new Date(b.p.createdAt) || a.p.number - b.p.number);
  const actions = decided.filter((x) => x.d.action !== 'wait').map(({ p, d }) => ({
    pr: p.number, title: p.title, author: p.author, action: d.action, reason: d.reason, head: p.headSha, ...(d.reviewer ? { reviewer: d.reviewer, effort: reviewEffort(p.fileStats, d.reviewer, d.visual) } : {}), ...(d.kind ? { kind: d.kind } : {}), ...(d.visual ? { visual: true } : {}),
  }));
  const waiting = decided.filter((x) => x.d.action === 'wait').map(({ p, d }) => ({ pr: p.number, reason: d.reason }));
  const prechecks = decided.filter((x) => x.d.precheck).map(({ p }) => ({ pr: p.number, head: p.headSha }));
  const batch = decided.filter(({ p, d }) => batchable(p, d, { mainSha, now, docsOnlyBases: same })).map(({ p }) => p.number);
  return { ok: true, main: mainSha, actions, waiting, prechecks, batch };
}

async function loadOne(client, number, now) {
  const { mainSha, prs } = await collectGateInput(client, { only: number });
  const pr = prs[0];
  if (!pr) throw new PmError(`PR #${number} không có trong danh sách PR mở nhắm vào main`);
  const same = await docsOnlyBases(client, [pr], mainSha);
  return { pr, mainSha, decision: decideGate(pr, { mainSha, now, docsOnlyBases: same }) };
}

/** Issue PR đóng khi merge: Closes/Fixes/Resolves #n trong thân PR, hoặc nhánh `<login>/<n>-...` (PR #171 thiếu Closes nên #167 bị báo trễ nhầm, 09/12). */
export const linkedIssues = (pr) => {
  const fromBody = [...String(pr.body ?? '').matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) #(\d+)/gi)].map((m) => Number(m[1]));
  const fromBranch = /^[^/]+\/(\d+)-/.exec(String(pr.headRef ?? ''))?.[1];
  const branchIssue = fromBranch && Number(fromBranch) !== pr.number ? [Number(fromBranch)] : [];
  return [...new Set([...fromBody, ...branchIssue])];
};

/** Link phiên claude.ai / dòng Claude-Session không được vào repo (PO 08/12). */
export const SESSION_LINK = /claude-session:|claude\.ai\/code\/session_/i;
/** Dòng `Claude-Session:` bỏ cả dòng; link phiên giữa câu chỉ bỏ phần `/session_…` (giữ chữ hợp lệ, review pm-skill #25). */
const LINK = String.raw`(?:https?:\/\/)?(?:www\.)?claude\.ai\/code\/session_[\w-]*(?:[?#][^\s)>]*)?`;
export const stripSessionLinks = (text) => String(text ?? '').split('\n')
  .filter((l) => !/^\s*claude-session:/i.test(l))
  .map((l) => l
    .replace(new RegExp(String.raw`\((https?:\/\/)?(www\.)?claude\.ai\/code\/session_[\w-]*(?:[?#][^\s)]*)?\)`, 'gi'), '(https://claude.ai/code)')
    .replace(new RegExp(String.raw`\s*<${LINK}>`, 'gi'), '')
    .replace(new RegExp(String.raw`\s*${LINK}`, 'gi'), ''))
  // Chốt an toàn: dạng lạ còn sót thì bỏ cả dòng như bản cũ.
  .filter((l) => !SESSION_LINK.test(l))
  .join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();

/** commit_message cho squash khi có commit chứa link phiên; undefined = để GitHub tự ghép như cũ. */
async function cleanSquashMessage(client, number) {
  try {
    const msgs = (await client.getAll(`${R}/pulls/${number}/commits`, { maxPages: 3, softCap: true })).map((c) => String(c?.commit?.message ?? ''));
    return msgs.some((m) => SESSION_LINK.test(m)) ? msgs.map((m) => `* ${stripSessionLinks(m)}`).join('\n\n') : undefined;
  } catch { return undefined; }
}

/** Kiểm lại điều kiện ngay trước khi merge; chỉ merge khi decideGate vẫn trả `merge`. `check(n)` = runCombined checkOnly, cho PR chỉ có hình. */
export async function runMerge({ client, number, now = new Date(), check }) {
  let { pr, mainSha, decision } = await loadOne(client, number, now);
  if (decision.action !== 'merge') return { ok: true, merged: false, pr: number, action: decision.action, reason: decision.reason };
  if (needsAssetCheck(pr.files)) {
    if (!check) throw new PmError(`PR #${number} chỉ có hình: cần npm run check trên main mới trước khi merge`);
    const t = await check(number);
    const stale = (why) => ({ ok: true, merged: false, pr: number, action: 'merge', reason: `${why} trong lúc npm run check, nhịp sau thử lại` });
    ({ pr, mainSha, decision } = await loadOne(client, number, now));
    if (t.base !== mainSha) return stale('main đổi');
    if (t.heads[0].head !== pr.headSha) return stale('head đổi');
    if (decision.action !== 'merge') return { ok: true, merged: false, pr: number, action: decision.action, reason: decision.reason };
    if (!t.result.check?.ok) {
      const why = t.result.conflict ? ['Không gộp được với `main` (conflict).'] : ['```text', ...failedTests(t.result.check?.tail), '```'];
      await client.post(`${R}/issues/${number}/comments`, [`**Kiểm nhanh trước merge: LỖI**: \`npm run check\` đỏ khi gộp với \`main\` \`${String(mainSha).slice(0, 7)}\`. @${pr.author} gộp \`main\` mới nhất, chạy \`npm run check\`, sửa rồi push.`, ...why, '', assetCheckMarker(pr.headSha, mainSha), '— PM (Claude)'].join('\n'));
      return { ok: true, merged: false, pr: number, action: 'wait', reason: 'npm run check đỏ trên main hiện tại' };
    }
  }
  return mergePr({ client, pr, decision });
}

/** Squash merge một PR ĐÃ được kiểm điều kiện (runMerge hoặc gate-batch.mjs), đóng Issue, bình luận, báo đổi luật. `sha` = commit mới của main. */
export async function mergePr({ client, pr, decision }) {
  const number = pr.number;
  let bodyCleanError;
  if (SESSION_LINK.test(pr.body)) await client.patch(`${R}/pulls/${number}`, { body: stripSessionLinks(pr.body) }).catch((e) => { bodyCleanError = e?.message ?? String(e); });
  const commitMessage = await cleanSquashMessage(client, number);
  const put = await client.put(`${R}/pulls/${number}/merge`, { merge_method: 'squash', sha: pr.headSha, ...(commitMessage ? { commit_message: commitMessage } : {}) });
  // Merge bằng token không chạy tự động "Closes #N" của GitHub: tự đóng Issue liên quan.
  const closed = [];
  for (const n of linkedIssues(pr)) {
    try {
      await client.patch(`${R}/issues/${n}`, { state: 'closed', state_reason: 'completed' });
      closed.push(n);
    } catch { /* Issue đã đóng hoặc không tồn tại: bỏ qua */ }
  }
  // Đã merge: lỗi khi đăng bình luận/Report không được làm mất kết quả merge (Opus review pm-skill #3).
  await client.post(`${R}/issues/${number}/comments`, `Cổng merge (phiên PM trực, D-030): ${decision.reason}. Đã squash merge.${closed.length ? ` Đã đóng ${closed.map((n) => `#${n}`).join(', ')}.` : ''}\n\n— PM (Claude)`).catch(() => {});
  const extra = { ...(put?.sha ? { sha: put.sha } : {}), ...(bodyCleanError ? { bodyCleanError } : {}) };
  if (!decision.ruleChange) return { ok: true, merged: true, pr: number, reason: decision.reason, closed, ...extra };
  // D-034: đổi luật không cần PO chốt trước, nên mọi lần đổi phải hiện ra trên Rule Change Report.
  const ruleFiles = pr.files.filter((f) => RULE_PATHS.test(f));
  const opus = parseMarkers(pr.comments).verdicts.filter((v) => v.sha === pr.headSha && v.reviewer === 'opus' && v.result === 'PASS').at(-1);
  const at = opus ? new Date(opus.at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'không rõ';
  let reportError;
  await client.post(`${R}/issues/${RULE_REPORT_ISSUE}/comments`, [
    `**Luật đã đổi: PR #${number}** — ${pr.title}`,
    `- File luật: ${ruleFiles.map((f) => `\`${f}\``).join(', ')}`,
    `- Opus ĐẠT lúc ${at} trên head \`${String(pr.headSha).slice(0, 7)}\`; PM trực merge (squash).`,
    `- Xem thay đổi: https://github.com/${REPO}/pull/${number}/files`,
    `- Không đồng ý: nhắn PM chat "hoàn tác PR #${number}" (PM mở PR revert).`,
    '', '— PM (Claude)',
  ].join('\n')).catch((e) => { reportError = e?.message ?? String(e); });
  return { ok: true, merged: true, pr: number, reason: decision.reason, closed, ruleChange: { title: pr.title, files: ruleFiles }, ...extra, ...(reportError ? { reportError } : {}) };
}

const NUDGES = {
  conflict: (pr) => `<!-- nudge-conflict sha=${pr.headSha} -->
@${pr.author} PR này đang **conflict với \`main\`**. Hãy chạy \`git fetch origin && git merge origin/main\` trên branch của bạn, giải conflict, chạy lại \`npm run check\`, rồi push (không force-push). Kẹt thì bình luận trên PR kèm file bị conflict (PM trực đọc ở nhịp kế tiếp).\n\n— PM (Claude)`,
  'dev-review': (pr, d) => `<!-- nudge-dev-review sha=${pr.headSha} -->
${(d.reviewers ?? []).map((l) => `@${l}`).join(' hoặc ')} nhờ duyệt **hình ảnh/UI** của PR này (D-040): kéo branch, chơi thử, so với art bible \`docs/design/ART_ISO.md\` + style tile, rồi bình luận một dòng riêng ở cuối: \`DUYỆT: ĐẠT ${String(pr.headSha).slice(0, 7)}\` hoặc \`DUYỆT: CẦN SỬA ${String(pr.headSha).slice(0, 7)}\` + danh sách lỗi. Lệch art bible là lỗi chặn.\n\n— PM (Claude)`,
  protected: (pr) => `<!-- nudge-protected sha=${pr.headSha} -->
@${pr.author} PR của dev không được sửa \`.github/\` (D-010): cổng merge không tự merge được PR này. Hãy tách phần \`.github/\` ra khỏi PR (PM xử lý workflow trong phiên PM), rồi push.\n\n— PM (Claude)`,
  'old-history': (pr) => `<!-- nudge-old-history sha=${pr.headSha} -->
@${pr.author} nhánh này mang **lịch sử git cũ** (trước lần viết lại 25/12), làm hơn 180 MB ảnh cũ quay lại repo, nên cổng không nhận. Cách sửa: clone repo mới vào thư mục mới, tạo nhánh mới từ \`main\`, rồi ở bản cũ chạy \`git format-patch\` cho các commit của bạn và \`git am\` ở bản mới, mở PR mới, rồi đóng PR này và xóa nhánh (\`git push origin --delete ${pr.headRef}\`). Đừng \`git pull\` hay merge giữa hai bản.\n\n— PM (Claude)`,
};

/** Nhắc tác giả PR dev (conflict, hoặc sửa `.github/`), một lần cho mỗi head (conflict dùng cùng dấu với scripts/nudge.sh). */
export async function runNotify({ client, number, now = new Date() }) {
  const { pr, decision } = await loadOne(client, number, now);
  const kind = decision.action === 'conflict' ? 'conflict' : decision.action === 'notify' ? decision.kind : null;
  if (!kind) return { ok: true, posted: false, pr: number, action: decision.action, reason: decision.reason };
  await client.post(`${R}/issues/${number}/comments`, NUDGES[kind](pr, decision));
  return { ok: true, posted: true, pr: number, kind };
}

/** Đánh dấu một việc PM trực vừa giao đi (mở phiên review, hỏi PO) bằng bình luận có dấu, để nhịp sau không làm lại. */
export async function postMarker({ client, number, marker, text }) {
  await client.post(`${R}/issues/${number}/comments`, `${text}\n\n${marker}\n— PM (Claude)`);
  return { ok: true, pr: number, marker };
}

/** PR dev CẦN SỬA 3 lần: PM nhận lại (gắn `pm-viec`, D-025/D-030). Chỉ chạy khi decideGate vẫn trả `takeover`. */
export async function runTakeover({ client, number, now = new Date() }) {
  const { decision } = await loadOne(client, number, now);
  if (decision.action !== 'takeover') return { ok: true, done: false, pr: number, action: decision.action, reason: decision.reason };
  await client.post(`${R}/issues/${number}/labels`, { 'labels[]': 'pm-viec' });
  await client.post(`${R}/issues/${number}/comments`, `PR đã CẦN SỬA 3 lần: PM nhận lại việc (nhãn \`pm-viec\`, D-025). Bạn chuyển sang việc khác theo \`AGENTS.md\`.\n\n— PM (Claude)`);
  return { ok: true, done: true, pr: number };
}
