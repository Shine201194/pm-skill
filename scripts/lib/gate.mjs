// Cổng merge chạy trong phiên PM trực (Issue #78, D-029; #82, D-030/D-031). Hàm thuần: không gọi mạng, không đọc đồng hồ.
// D-030: AI duyệt (Opus/Sonnet theo loại PR), KHÔNG còn dev approve / dự phòng 12 giờ / review chéo.
// "CI xanh" = dấu `pm-test: PASS` trên đúng cặp (head của PR, main hiện tại).

export const PM_ACCOUNT = 'Shine201194';
/** Chỉ bình luận của các tài khoản này mới được tính là dấu pm-test / pm-verdict / pm-reviewer. */
// D-031: Actions tắt hẳn nên claude[bot] không còn là tác giả tin cậy; phiên cloud đăng bằng tài khoản PM.
export const TRUSTED = [PM_ACCOUNT];
/** Phiên review đã mở cho head này thì không mở lại trong khoảng này (mỗi PR mỗi nhịp tối đa một lượt). */
export const REVIEW_DISPATCH_MINUTES = 90;
/** CẦN SỬA từng này lần trên cùng PR: PR dev → PM nhận lại; PR của PM → hỏi PO (D-030). */
export const MAX_FAILS = 3;
/** PR nhỏ (thêm+xóa < ngưỡng, không tính test và asset) dùng effort thấp hơn. */
export const SMALL_PR_LINES = 100;
// Chỉ PR mà MỌI file nằm trong danh sách này mới do Sonnet duyệt (UI, test, asset, tài liệu); file nào khác (core, scripts,
// package, cấu hình build/test, index.html, src/main.ts, file luật...) và PR của PM → Opus (review #83, mục 5).
export const SONNET_PATHS = /^(src\/game\/|tests\/|public\/|docs\/)|\.md$/;
const OPUS_RULE_PATHS = /^docs\/(PROCESS|CODING_RULES|DECISIONS)\.md$/; // nằm trong docs/ nhưng là file luật
// Đường dẫn tính là code (luồng test → review → merge); cùng định nghĩa cũ của claude-review.yml (đã xóa, D-031).
export const CODE_PATHS = /^(src\/|tests\/|scripts\/|\.github\/|package\.json$|package-lock\.json$|vite\.config|playwright\.config|tsconfig|index\.html$)/;
export const RULE_PATHS = /^(AGENTS\.md|docs\/PROCESS\.md|docs\/CODING_RULES\.md|docs\/DECISIONS\.md)$/;
export const PROTECTED = /^\.github\//;
// PR đổi dependency thì không tự test: `npm ci` tải mã từ ngoài vào (PO chốt 03/12), PM kiểm tay.
export const DEPS_PATHS = /^(package\.json|package-lock\.json|npm-shrinkwrap\.json|\.npmrc)$/;
// Định nghĩa docs-only (như ci.yml cũ, đã xóa, D-031): MỌI file phải khớp thì mới được bỏ qua test và review (Opus review #79).
export const DOCS_PATHS = /^(docs\/|public\/assets\/)|\.md$/;
// D-035: PR đổi hình ảnh hoặc màn hình game phải được chấm cạnh concept trước khi merge.
// PO 09/12: Sonnet chấm; Opus khi Sonnet ghi pm-needs-opus, từ vòng 3, hoặc PR có file khó/luật.
export const VISUAL_PATHS = /^(public\/assets\/(?!.*\.md$)|src\/game\/(scenes|ui|field|iso)\/)/;
// D-040 (PO 17/12): hình ảnh/UI do hai dev làm và duyệt chéo. PR dev có đổi màn hình/ảnh và mọi file trong SONNET_PATHS
// (không phải file luật) → dev còn lại duyệt bằng dòng `DUYỆT: ĐẠT|CẦN SỬA <sha>`; không mở phiên AI. PR của PM đổi màn hình
// → Opus (code) + một dev ĐẠT (hình). Không còn phiên AI chấm hình (D-035 bị thay cho phần này).
export const DEVS = ['luthecat0202', 'Lycat0202'];
const DEV_VERDICT = /^DUYỆT:\s*(ĐẠT|CẦN SỬA)\s+([0-9a-z]{7,40})\s*$/i;

/** Verdict hình ảnh của dev: dòng riêng `DUYỆT: ĐẠT|CẦN SỬA <sha>` (dòng khớp cuối cùng của bình luận, bỏ khối code/trích dẫn). */
export function parseDevVerdicts(comments) {
  const out = [];
  for (const c of comments ?? []) {
    const login = c.user?.login;
    if (!DEVS.includes(login)) continue;
    const text = String(c.body ?? '').replace(/```[\s\S]*?(```|$)/g, '').split('\n').filter((l) => !l.trimStart().startsWith('>'));
    const m = text.map((l) => DEV_VERDICT.exec(l.trim())).filter(Boolean).at(-1);
    if (m) out.push({ result: m[1].toUpperCase() === 'ĐẠT' ? 'PASS' : 'FAIL', sha: m[2].toLowerCase(), login, at: new Date(c.created_at).getTime() });
  }
  return out;
}
/** Verdict dev mới nhất cho head (sha là tiền tố của head), từ dev được phép (không phải tác giả). */
export function devVerdictFor(pr, allowed) {
  const head = String(pr.headSha).toLowerCase();
  return parseDevVerdicts(pr.comments).filter((v) => allowed.includes(v.login) && head.startsWith(v.sha)).reduce((b, v) => (!b || v.at >= b.at ? v : b), null);
}

/** Chọn người duyệt AI (D-030): Opus cho core/scripts/package/luật hoặc PR của PM; Sonnet cho phần còn lại. */
export const pickReviewer = (files, { isPmPr = false } = {}) => (isPmPr || (files ?? []).some((f) => !SONNET_PATHS.test(f) || RULE_PATHS.test(f) || OPUS_RULE_PATHS.test(f)) ? 'opus' : 'sonnet');

const TEST_OR_ASSET = /^(tests\/|public\/assets\/)|\.(test|spec)\.[cm]?[jt]sx?$/;
/** Effort cho phiên review. `stats`: [{filename, additions, deletions}]. PR nhỏ: Opus `low`, Sonnet `medium`; PR lớn (hoặc không rõ): `high`. */
export function reviewEffort(stats, reviewer, visual = false) {
  if (reviewer === 'opus') return 'low'; // PO 03/12: mọi review Opus chạy low để tiết kiệm hạn mức
  if (visual) return 'high';
  if (!Array.isArray(stats) || !stats.length) return 'high';
  const lines = stats.filter((f) => !TEST_OR_ASSET.test(String(f.filename))).reduce((n, f) => n + (f.additions ?? 0) + (f.deletions ?? 0), 0);
  if (lines >= SMALL_PR_LINES) return 'high';
  return reviewer === 'opus' ? 'low' : 'medium';
}

const ts = (c) => new Date(c.created_at).getTime();
const body = (c) => String(c.body ?? '');
export const isTrusted = (c) => TRUSTED.includes(c.user?.login);
const isHuman = (c) => c.user?.type !== 'Bot' && !String(c.user?.login ?? '').endsWith('[bot]');
/** Một quy ước duy nhất cho `/review` (gate và pm-scan/pm-daily): bình luận của người (không phải bot), mở đầu bằng `/review`. */
export const isReviewRequest = (c) => isHuman(c) && /^\/review\b/.test(body(c).trim());
const latest = (list) => list.reduce((best, x) => (!best || x.at >= best.at ? x : best), null);

const MARKER_LINE = /^<!--\s*pm-(test|verdict|reviewer|security|needs-opus|ask-po)(?::\s*|\s+|(?=\s*-->))(.*?)\s*-->$/;
// Dòng được phép đứng SAU khối dấu: chữ ký, hàng kẻ, footer của công cụ.
const isTrailer = (l) => !l.trim() || l.trim() === '---' || /^_?Generated by\b/.test(l.trim()) || l.trim().startsWith('—');

/** Các dòng dấu trong KHỐI DẤU CUỐI của bình luận: bỏ trailer ở cuối, rồi lấy các dòng dấu liên tiếp phía trên. */
export function trailingMarkerLines(text) {
  const lines = text.split('\n');
  let end = lines.length;
  while (end > 0 && isTrailer(lines[end - 1])) end--;
  let start = end;
  while (start > 0 && MARKER_LINE.test(lines[start - 1].trim()) && lines[start - 1] === lines[start - 1].trim()) start--;
  return lines.slice(start, end);
}

/**
 * Đọc các dấu tin cậy từ bình luận. Chỉ nhận khi: (a) tác giả tin cậy; (b) dấu nằm trên dòng riêng, khớp TOÀN dòng, trong khối
 * dấu cuối bình luận (sau khi bỏ khối ``` và dòng trích dẫn); (c) đúng loại: bình luận có pm-test không được có pm-verdict /
 * pm-reviewer và ngược lại (có cả hai thì bỏ hết). Dữ liệu do mã PR tạo ra không bao giờ nằm ở khối cuối (Opus review #79 lần 5).
 */
export function parseMarkers(comments) {
  const tests = [];
  const verdicts = [];
  const askPo = [];
  for (const c of comments ?? []) {
    if (!isTrusted(c)) continue;
    // Bỏ khối ``` (kể cả khối mở dở đến hết bình luận), dòng trích dẫn `>` và code nội dòng.
    const text = body(c).replace(/```[\s\S]*?(```|$)/g, '').split('\n').filter((l) => !l.trimStart().startsWith('>')).join('\n').replace(/`[^`\n]*`/g, '');
    const block = trailingMarkerLines(text);
    const kinds = new Set(block.map((l) => MARKER_LINE.exec(l.trim())[1]));
    // pm-ask-po đứng một mình (bình luận do pm-tick đăng); lẫn với dấu khác thì bỏ hết.
    if (kinds.has('ask-po') && kinds.size > 1) continue;
    if (kinds.has('test') && (kinds.has('verdict') || kinds.has('reviewer') || kinds.has('security') || kinds.has('needs-opus'))) continue;
    for (const l of block) {
      const m = MARKER_LINE.exec(l.trim());
      if (m[1] === 'ask-po') {
        const a = /^sha=(\S+)$/.exec(m[2]);
        if (a) askPo.push({ sha: a[1], at: ts(c) });
      } else if (m[1] === 'test') {
        const t = /^(PASS|FAIL)\s+sha=(\S+)\s+base=(\S+)$/.exec(m[2]);
        if (t) tests.push({ result: t[1], sha: t[2], base: t[3], at: ts(c) });
      } else if (m[1] === 'verdict') {
        const v = /^(PASS|FAIL)\s+sha=(\S+)$/.exec(m[2]);
        if (!v) continue;
        // pm-reviewer nhận khi cùng khối dấu với verdict và (nếu có sha) khớp sha của verdict.
        const reviewer = block.map((x) => /^<!--\s*pm-reviewer:\s*(opus|sonnet)(?:\s+sha=(\S+))?\s*-->$/.exec(x.trim())).filter(Boolean).find((r) => !r[2] || r[2] === v[2]);
        // `needsOpus`: dấu `<!-- pm-needs-opus -->` riêng (không đoán theo câu chữ) → head này phải do Opus duyệt (D-030).
        // `security`: dấu `<!-- pm-security sha=<head> -->` đúng sha của verdict → luôn đến PO (ask_po).
        const flags = block.map((x) => MARKER_LINE.exec(x.trim()));
        const security = flags.some((m) => m[1] === 'security' && m[2] === `sha=${v[2]}`);
        const needsOpus = reviewer?.[1] !== 'opus' && flags.some((m) => m[1] === 'needs-opus');
        verdicts.push({ result: v[1], sha: v[2], opus: reviewer?.[1] === 'opus', reviewer: reviewer?.[1] ?? null, needsOpus, security, at: ts(c) });
      }
    }
  }
  return { tests, verdicts, askPo };
}

/** PR chỉ có hình: không e2e, nhưng phải qua `npm run check` trên main mới (#427 làm main đỏ vì unit test đo hình, 23/12). */
export const needsAssetCheck = (files) => (files ?? []).some((f) => /^public\/assets\//.test(f)) && files.every((f) => DOCS_PATHS.test(f) && !CODE_PATHS.test(f));
export const assetCheckMarker = (head, base) => `<!-- pm-asset-check-failed sha=${head} base=${base} -->`;
const assetCheckFailed = (pr, main) => hasMarker(pr.comments, assetCheckMarker(pr.headSha, main)) > -Infinity;

/** Số phiên xem hình tối đa cho một head; quá thì để dev duyệt như thường. */
export const MAX_PRECHECKS = 2;
/** PO 22/12: head này còn cần phiên Opus xem hình trước (chưa có kết quả, chưa mở phiên hoặc phiên mở quá 90 phút mà không có kết quả). */
const needsPrecheck = (pr, now) => {
  if (hasMarker(pr.comments, `<!-- pm-precheck-done sha=${pr.headSha} -->`) > -Infinity) return false;
  const opened = `<!-- pm-precheck-dispatch sha=${pr.headSha} `;
  if ((pr.comments ?? []).filter((c) => isTrusted(c) && body(c).includes(opened)).length >= MAX_PRECHECKS) return false;
  return now.getTime() - hasMarker(pr.comments, opened) >= REVIEW_DISPATCH_MINUTES * 60000;
};

/** Phiên gỡ conflict PR của PM mở quá lâu mà PR vẫn conflict → báo PO. */
export const CONFLICT_STALE_HOURS = 2;

const hasNudged = (comments, sha) => (comments ?? []).some((c) => isTrusted(c) && body(c).includes(`<!-- nudge-conflict sha=${sha} -->`));

export const hasMarker = (comments, marker) => (comments ?? []).filter((c) => isTrusted(c) && body(c).includes(marker)).reduce((m, c) => Math.max(m, ts(c)), -Infinity);

/**
 * pr: {number, author, headRef, headSha, draft, mergeableState, files[], comments[], reviews[], labels?[]}
 * ctx: {mainSha, now: Date, docsOnlyBases?: Set<sha>, assumeTested?: boolean}
 * `assumeTested` (test gộp, PO 22/12): coi như pm-test xanh để biết PR còn thiếu gì khác không. Chỉ gate-batch.mjs dùng, khi cả nhóm
 * đã/sẽ được test chung; pm-test FAIL đúng (head, main hiện tại) vẫn chặn.
 * → {action: 'conflict'|'resolve_conflict'|'notify'|'test'|'review'|'merge'|'takeover'|'ask_po'|'wait', reason, reviewer?, kind?, ruleChange?}
 */
// 19/12 (PR #331 kẹt 8 giờ): package.json chỉ đổi "scripts" thì không đổi dependency → cho đi luồng test bình thường.
// So sánh JSON ở base và head sau khi bỏ "scripts" (khoá sắp xếp ổn định); thiếu hoặc hỏng → false (vẫn chờ PM kiểm tay).
const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare', 'dependencies', 'prepublish'];
export function pkgScriptsOnly(baseText, headText) {
  try {
    const [b, h] = [JSON.parse(baseText), JSON.parse(headText)];
    if (!b || !h || typeof b !== 'object' || typeof h !== 'object') return false;
    // Review #41: base ở dạng chuẩn của npm (2 dấu cách) thì head cũng phải chuẩn, chặn khoá trùng đánh lừa người đọc diff.
    const canon = (o, t) => `${JSON.stringify(o, null, 2)}\n` === t;
    if (canon(b, baseText) && !canon(h, headText)) return false;
    // Review #41: hook chạy lúc `npm install` / `npm ci` (không có --ignore-scripts) vẫn phải PM kiểm tay.
    const hooks = (o) => JSON.stringify(INSTALL_HOOKS.map((k) => o.scripts?.[k] ?? null));
    if (hooks(b) !== hooks(h)) return false;
    delete b.scripts; delete h.scripts;
    return JSON.stringify(stable(b)) === JSON.stringify(stable(h));
  } catch { return false; }
}

export function decideGate(pr, ctx) {
  const wait = (reason) => ({ action: 'wait', reason });
  const head = pr.headSha;
  const files = pr.files ?? [];
  const isPm = pr.author === PM_ACCOUNT;
  const pmPr = isPm && String(pr.headRef).startsWith('claude/');
  const docsOnly = files.length > 0 && files.every((f) => DOCS_PATHS.test(f) && !CODE_PATHS.test(f));
  const touchesCode = !docsOnly; // mọi thứ không phải tài liệu/asset đi luồng test → review → merge
  const touchesRules = files.some((f) => RULE_PATHS.test(f));
  const touchesVisual = files.some((f) => VISUAL_PATHS.test(f));
  const { tests, verdicts, askPo } = parseMarkers(pr.comments);

  if (pr.draft) return wait('draft');
  if (!files.length) return wait('PR không có file nào');
  if (pr.oldHistory === 'unknown') return wait('chưa kiểm được lịch sử git của nhánh (GitHub lỗi): chờ nhịp sau');
  if (pr.oldHistory) {
    return hasMarker(pr.comments, `<!-- nudge-old-history sha=${head} -->`) > -Infinity
      ? wait('nhánh mang lịch sử git cũ: chờ tác giả làm lại từ bản clone mới')
      : { action: 'notify', kind: 'old-history', reason: 'nhánh mang lịch sử git cũ: nhắc tác giả làm lại từ bản clone mới' };
  }
  const depFiles = files.filter((f) => DEPS_PATHS.test(f));
  const scriptsOnly = depFiles.length === 1 && depFiles[0] === 'package.json' && pr.pkgScriptsOnly === true;
  if (depFiles.length && !scriptsOnly) return wait('PR đổi dependency (package.json, package-lock.json, .npmrc): không tự test, PM kiểm tay');
  if (pr.filesIncomplete) return wait('danh sách file của PR không đầy đủ (PR quá lớn): không đoán, PM xem tay');
  // PR của dev không được sửa .github/ (chỉ PM sửa workflow).
  if (!isPm && files.some((f) => PROTECTED.test(f))) {
    const nudged = hasMarker(pr.comments, `<!-- nudge-protected sha=${head} -->`) > -Infinity;
    return nudged ? wait('PR của dev sửa `.github/`: không tự merge (D-010), PM xử lý trong phiên PM') : { action: 'notify', kind: 'protected', reason: 'PR của dev sửa `.github/`: nhắc tác giả tách phần đó ra' };
  }
  if (pr.mergeableState === 'dirty') {
    if (isPm) {
      // PR của PM: PM trực mở một phiên Sonnet gỡ conflict (mỗi head một lần); quá 2 giờ chưa gỡ được thì pm-tick báo PO.
      const sent = hasMarker(pr.comments, `<!-- pm-conflict-dispatch sha=${head} `);
      if (sent === -Infinity) return { action: 'resolve_conflict', reason: 'PR của PM conflict với main: mở phiên gỡ' };
      return ctx.now.getTime() - sent >= CONFLICT_STALE_HOURS * 3600000
        ? wait('conflict với main: PR của PM, phiên gỡ chưa xong sau 2 giờ')
        : wait('conflict với main: PR của PM, đã mở phiên gỡ');
    }
    return hasNudged(pr.comments, head) ? wait('conflict với main (đã nhắc tác giả cho commit này)') : { action: 'conflict', reason: 'PR conflict với main' };
  }

  const failShas = new Set(verdicts.filter((v) => v.result === 'FAIL').map((v) => v.sha));
  const asks = (pr.comments ?? []).filter(isReviewRequest);
  const lastAsk = asks.length ? Math.max(...asks.map(ts)) : -Infinity;
  // Sau khi đã hỏi PO (bảo mật, hay CẦN SỬA 3 lần của PR PM) chỉ /review của PO mới mở lại việc duyệt (review #83, mục 3).
  const poAsks = asks.filter((c) => c.user?.login === PM_ACCOUNT);
  const lastPoAsk = poAsks.length ? Math.max(...poAsks.map(ts)) : -Infinity;
  // Dấu hỏi PO: chỉ tính khi nằm trong khối dấu cuối bình luận (parseMarkers), mới nhất của sha đó.
  const askedAtSha = (sha) => askPo.filter((a) => a.sha === sha).reduce((m, a) => Math.max(m, a.at), -Infinity);

  // Phát hiện bảo mật không bao giờ tự bỏ qua (B1 review #83): xét theo PR chứ KHÔNG theo head, và TRƯỚC mọi nhánh merge
  // (kể cả PR chỉ còn tài liệu/asset), nên đổi head hay bỏ phần code đều không làm mất cờ. Hỏi PO một lần (dấu pm-ask-po
  // đăng SAU verdict bảo mật), dừng duyệt và merge tới khi PO trả lời bằng /review; bảo mật mới (verdict mới hơn) thì hỏi lại.
  const sec = latest(verdicts.filter((v) => v.security));
  if (sec) {
    const askedAt = askPo.filter((a) => a.at > sec.at).reduce((m, a) => Math.max(m, a.at), -Infinity);
    if (askedAt === -Infinity) return { action: 'ask_po', kind: 'security', reason: `PR #${pr.number} phát hiện bảo mật (verdict của người duyệt cho commit ${String(sec.sha).slice(0, 7)})` };
    if (lastPoAsk <= askedAt) return wait('phát hiện bảo mật: đã hỏi PO, dừng duyệt và merge tới khi PO trả lời bằng /review');
  }

  // Trước MỌI nhánh merge của PR chỉ có hình (dev, PM, kèm luật), kẻo mỗi nhịp lại check và bình luận (review #48).
  if (needsAssetCheck(files) && assetCheckFailed(pr, ctx.mainSha)) return wait('PR chỉ có hình nhưng npm run check đỏ trên main hiện tại: tác giả sửa rồi push');

  // Chỉ tài liệu/asset và không đổi luật: không test, không review AI (D-017).
  if (!touchesCode && !touchesRules && !touchesVisual) return { action: 'merge', reason: 'PR chỉ có tài liệu (D-017)' };

  // D-040: PR hình ảnh/UI của dev → dev còn lại duyệt (không AI). Có code thì vẫn cần pm-test PASS trên (head, main hiện tại).
  const devVisual = !isPm && DEVS.includes(pr.author) && touchesVisual && !touchesRules && files.every((f) => SONNET_PATHS.test(f) && !OPUS_RULE_PATHS.test(f));
  const devGate = (allowed, prefix) => {
    const dv = devVerdictFor(pr, allowed);
    const who = allowed.map((l) => `@${l}`).join(' hoặc ');
    if (!dv) return hasMarker(pr.comments, `<!-- nudge-dev-review sha=${head} -->`) > -Infinity ? wait(`${prefix}chờ ${who} duyệt hình ảnh (DUYỆT: ĐẠT <sha>)`) : { action: 'notify', kind: 'dev-review', reviewers: allowed, reason: `${prefix}nhắc ${who} duyệt hình ảnh (D-040)` };
    if (dv.result === 'FAIL') return wait(`${prefix}@${dv.login} duyệt CẦN SỬA: chờ tác giả sửa và push`);
    return null;
  };

  // D-030: CHANGES_REQUESTED của dev KHÔNG chặn merge (Opus đọc làm tham khảo); không còn dev approve / 12 giờ.
  const forHead = tests.filter((t) => t.sha === head);
  // `docsOnlyBases`: các main cũ mà từ đó tới main hiện tại chỉ đổi tài liệu → kết quả test vẫn dùng được (PO 09/12).
  const current = (b) => b === ctx.mainSha || Boolean(ctx.docsOnlyBases?.has(b));
  const lastTest = latest(forHead.filter((t) => current(t.base)));
  const needsTest = touchesCode && lastTest?.result !== 'PASS' && !ctx.assumeTested;
  if (touchesCode) {
    if (lastTest?.result === 'FAIL') return wait('test đỏ trên (head, main) hiện tại: tác giả sửa rồi push (hoặc PM chạy lại --test)');
    // Review cần pm-test PASS cho head (bất kể main lúc đó); nếu chưa có thì test trước.
    if (needsTest && !lastTest && !forHead.some((t) => t.result === 'PASS')) return { action: 'test', reason: 'chưa có pm-test cho head' };
  }

  if (devVisual) {
    const others = DEVS.filter((l) => l !== pr.author);
    const g = devGate(others, '');
    if (g) return !devVerdictFor(pr, others) && needsPrecheck(pr, ctx.now) ? { ...g, precheck: true } : g;
    if (needsTest) return { action: 'test', reason: 'main đã đổi kể từ lần test gần nhất' };
    return { action: 'merge', reason: `${touchesCode ? 'pm-test xanh, ' : ''}dev duyệt ĐẠT (D-040)` };
  }

  // Giới hạn vòng duyệt: CẦN SỬA lần 3 trên cùng PR (đếm theo head khác nhau).
  const lastAny = latest(verdicts);
  const taken = (pr.labels ?? []).includes('pm-viec');
  if (failShas.size >= MAX_FAILS && !verdicts.some((v) => v.sha === head && v.result === 'PASS')) {
    if (pmPr) {
      const askedAt = askedAtSha(head);
      if (askedAt === -Infinity) return { action: 'ask_po', reason: `PR #${pr.number} CẦN SỬA ${failShas.size} lần (3 lần trở lên): dừng duyệt tới khi PO trả lời` };
      if (lastPoAsk <= askedAt) return wait('PR của PM CẦN SỬA 3 lần: đã hỏi PO, dừng duyệt tới khi PO trả lời (/review của PO)');
    } else if (!taken) {
      return { action: 'takeover', reason: `PR CẦN SỬA ${failShas.size} lần: PM nhận lại việc (gắn pm-viec, D-025)` };
    }
  }

  // Người duyệt bắt buộc (D-032, PO 03/12): PR của PM (Sonnet hay Opus viết) → Opus duyệt; PR dev → Sonnet, phần khó/quan trọng
  // (core, scripts, package, file luật, file cấu hình), PR dev bị PM nhận lại, hoặc Sonnet ghi "cần Opus" → Opus.
  // D-040: không còn phiên AI chấm hình; PR hình ảnh của dev do dev duyệt (nhánh devVisual ở trên).
  // Đếm FAIL trên các head KHÁC head hiện tại; head hiện tại bị FAIL thì vẫn cần Opus (review #27: Sonnet PASS đến muộn không được lách).
  const escalated = verdicts.some((v) => v.sha === head && v.needsOpus) || (taken && failShas.size >= MAX_FAILS);
  const reviewer = touchesRules || escalated ? 'opus' : pickReviewer(files, { isPmPr: pmPr });
  const satisfied = (v) => v.reviewer === 'opus' || (reviewer === 'sonnet' && !v.needsOpus);
  const last = latest(verdicts.filter((v) => v.sha === head && satisfied(v)));
  // Dấu chống mở trùng chỉ tính cho đúng người duyệt cần: Sonnet xong rồi nâng lên Opus thì mở Opus ngay (PR #103).
  const dispatchedAt = hasMarker(pr.comments, `<!-- pm-review-dispatch sha=${head} reviewer=${reviewer} `);
  const wantsReview = !last || lastAsk > (lastAny?.at ?? -Infinity);
  if (wantsReview) {
    // Mỗi PR mỗi nhịp tối đa một lượt: đã mở phiên cho head này gần đây (và chưa có /review mới hơn) thì chờ.
    if (dispatchedAt > -Infinity && ctx.now.getTime() - dispatchedAt < REVIEW_DISPATCH_MINUTES * 60000 && lastAsk <= dispatchedAt) return wait('phiên review đã mở cho head này (đang chạy), chờ verdict');
    return { action: 'review', reviewer, reason: !last ? `chưa có verdict ${reviewer === 'opus' ? 'Opus ' : ''}cho head` : '/review mới hơn verdict cuối' };
  }
  if (last.result === 'FAIL') return wait('review CẦN SỬA (verdict FAIL): chờ tác giả sửa và push');

  // pm-test phải đúng cặp (head, main hiện tại): main đổi → test lại (thay cho job integration).
  if (needsTest) return { action: 'test', reason: 'main đã đổi kể từ lần test gần nhất' };

  // D-040: PR của PM đổi màn hình cần thêm một dev ĐẠT về hình ảnh (sau khi Opus ĐẠT code).
  if (isPm && touchesVisual) {
    const g = devGate(DEVS, 'Opus ĐẠT; ');
    if (g) return g;
  }

  // PR đổi luật: chỉ cần Opus ĐẠT (D-034, PO chốt 03/12); sau merge, runMerge đăng lên Rule Change Report.
  if (touchesRules) return { action: 'merge', ruleChange: true, reason: `${touchesCode ? 'pm-test xanh, ' : ''}Opus ĐẠT, đổi luật (D-034)` };
  return { action: 'merge', reason: `${touchesCode ? 'pm-test xanh, ' : ''}${last.reviewer === 'opus' ? 'Opus' : 'Sonnet'} ĐẠT (D-030)` };
}
