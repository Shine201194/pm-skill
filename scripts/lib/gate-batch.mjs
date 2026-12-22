// Test gộp (PO 22/12): các PR đã đủ duyệt, chỉ còn thiếu pm-test, được gộp chung lên main, test MỘT lần, xanh thì merge cả nhóm.
// Bảo đảm giữ nguyên như test từng PR: thứ được test chính là main sau khi merge cả nhóm (so cây git sau từng lần merge).
// Đỏ hoặc xung đột → không merge PR nào; mỗi head nhận dấu pm-batch-failed để lượt sau test riêng, tìm ra PR gây lỗi.
import { decideGate } from './gate.mjs';
import { batchFailedMarker, collectGateInput, mergePr } from './gate-run.mjs';
import { failedTests, runCombined, sanitizeUntrusted } from './gate-test.mjs';
import { PmError, REPO } from './gh.mjs';

const R = `repos/${REPO}`;
/** Nhóm lớn hơn thì dễ đỏ và khó tìm PR gây lỗi. */
export const MAX_BATCH = 4;
/** Ngay sau merge, GitHub có thể còn trả main cũ hoặc 405 "Base branch was modified": thử lại ngần này lần. */
const TRIES = 6;
const WAIT_MS = 3000;
const list = (ns) => ns.map((n) => `#${n}`).join(', ');
const short = (s) => String(s).slice(0, 7);
const errText = (e) => String(e?.message ?? e);

export function batchNumbers(text) {
  const ns = String(text ?? '').split(',').map((x) => Number(x.trim()));
  if (ns.length < 2 || ns.length > MAX_BATCH || ns.some((n) => !Number.isInteger(n) || n <= 0) || new Set(ns).size !== ns.length) throw new PmError(`--batch cần 2–${MAX_BATCH} số PR khác nhau, cách nhau dấu phẩy`);
  return ns;
}

/** Đọc lại GitHub; trả lỗi (chuỗi) nếu có PR không còn chỉ thiếu mỗi test. `heads`: đòi đúng head đã test. */
async function recheck(client, numbers, now, heads) {
  const { mainSha, prs } = await collectGateInput(client);
  const out = [];
  for (const n of numbers) {
    const pr = prs.find((p) => p.number === n);
    if (!pr) return { mainSha, problem: `PR #${n} không còn trong danh sách PR mở nhắm vào main` };
    const want = heads?.find((h) => h.pr === n)?.head;
    if (want && pr.headSha !== want) return { mainSha, problem: `PR #${n} đổi head trong lúc test (${short(want)} → ${short(pr.headSha)})` };
    const decision = decideGate(pr, { mainSha, now, assumeTested: true });
    if (decision.action !== 'merge') return { mainSha, problem: `PR #${n} chưa đủ điều kiện: ${decision.reason}` };
    out.push({ pr, decision });
  }
  return { mainSha, items: out };
}

/** Merge cả nhóm đã test xanh. `alert` = nhóm mới vào main một phần, hoặc main khác bản đã test: PM chat phải xem ngay. */
export async function mergeBatch({ client, tested, now = new Date(), sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const numbers = tested.heads.map((h) => h.pr);
  const merged = [];
  const ruleChanges = [];
  const reportErrors = [];
  const done = (o = {}) => ({ merged, ...(ruleChanges.length ? { ruleChanges } : {}), ...(reportErrors.length ? { reportErrors } : {}), ...o });
  // Kiểm TẤT CẢ trước khi merge PR đầu: có gì đổi thì không merge PR nào.
  const first = await recheck(client, numbers, now, tested.heads);
  if (first.problem) return done({ reason: first.problem });
  if (first.mainSha !== tested.base) return done({ reason: `main đổi trong lúc test (${short(tested.base)} → ${short(first.mainSha)})` });

  let main = tested.base;
  let previous = null;
  const stop = (why) => done({ main, alert: `${why}. Đã merge ${list(merged) || 'chưa PR nào'}, còn ${list(numbers.filter((n) => !merged.includes(n))) || 'không PR nào'}: main có thể là bản chưa được test đúng như vậy. Xem máy khác có vừa merge các PR này không; không phải thì chạy test trên main` });
  for (const [i, n] of numbers.entries()) {
    let r;
    for (let t = 1; !r; t++) {
      try {
        const cur = i === 0 && t === 1 ? first : await recheck(client, [n], now, tested.heads);
        if (cur.mainSha !== main) {
          if (cur.mainSha !== previous || t >= TRIES) return stop(`main không như dự kiến trước khi merge #${n} (${short(cur.mainSha)}, chờ ${short(main)})`);
        } else if (cur.problem) return merged.length ? stop(cur.problem) : done({ reason: cur.problem });
        else {
          const item = cur.items.find((x) => x.pr.number === n);
          r = await mergePr({ client, pr: item.pr, decision: { ...item.decision, reason: `${item.decision.reason}; test gộp ${list(numbers)} trên main ${short(tested.base)}: ${tested.result.e2e.passed} e2e pass, 0 fail` } });
          break;
        }
      } catch (e) {
        if (!/HTTP 405|Base branch was modified/i.test(errText(e)) || t >= TRIES) return merged.length ? stop(`merge #${n} lỗi: ${errText(e)}`) : done({ alert: `merge #${n} lỗi: ${errText(e)}. Kiểm PR này đã vào main chưa` });
      }
      await sleep(WAIT_MS);
    }
    merged.push(n);
    if (r.ruleChange) ruleChanges.push({ pr: n, title: r.ruleChange.title });
    if (r.reportError) reportErrors.push({ pr: n, error: r.reportError });
    previous = main;
    main = r.sha;
    let tree;
    try { tree = (await client.get(`${R}/git/commits/${main}`))?.tree?.sha; } catch (e) { return stop(`không đọc được main sau khi merge #${n}: ${errText(e)}`); }
    if (tree !== tested.trees[i]) return stop(`main sau khi merge #${n} khác bản đã test`);
  }
  return done({ main });
}

function failText({ numbers, tested }) {
  const { result: x, base } = tested;
  const lines = [`**Test gộp ${list(numbers)}: LỖI** trên \`main\` \`${short(base)}\`. Không merge PR nào; cổng sẽ test riêng từng PR để tìm PR gây lỗi. Tác giả chưa cần làm gì.`];
  if (x.conflict) lines.push(`- #${x.conflictPr} xung đột với các PR đứng trước trong nhóm.`);
  else if (!x.check.ok) lines.push('- `npm run check`: ❌', '```text', ...failedTests(x.check.tail), '```');
  else lines.push(`- Playwright: ${Number(x.e2e.passed) || 0} pass, ${Number(x.e2e.failed) || 0} fail`, '```text', ...x.e2e.failures.slice(0, 4).map((f) => sanitizeUntrusted(f)), '```');
  return lines.join('\n');
}

/** `test` thay được để kiểm thử; mặc định là runCombined (cùng sandbox với --test). */
export async function runBatch({ client, numbers, repoDir, budgetMs, now = new Date(), sleep, test = (ns) => runCombined({ client, numbers: ns, repoDir, ...(budgetMs ? { budgetMs } : {}) }) }) {
  const before = await recheck(client, numbers, now);
  if (before.problem) return { ok: true, result: 'NOT_READY', merged: [], reason: before.problem };
  // Từng PR độc lập: đăng hỏng một PR không được làm PR khác mất dấu (review pm-skill #47).
  const mark = async (heads, text) => {
    const errors = [];
    for (const h of heads) await client.post(`${R}/issues/${h.pr}/comments`, `${text}\n\n${batchFailedMarker(h.head)}\n— PM (Claude)`).catch((e) => errors.push(e));
    if (errors.length) throw errors[0];
  };
  let tested;
  try { tested = await test(numbers); } catch (e) {
    if (e?.code === 'LOCK_BUSY') throw e; // chưa test gì: không đánh dấu
    // Hết giờ hay sandbox hỏng: không đánh dấu thì nhịp nào cũng chọn lại đúng nhóm này và chặn mọi PR khác (review pm-skill #47).
    await mark(before.items.map(({ pr }) => ({ pr: pr.number, head: pr.headSha })), `**Test gộp ${list(numbers)}: không chạy xong** (hết giờ hoặc lỗi máy test). Không merge PR nào; cổng sẽ test riêng từng PR. Tác giả chưa cần làm gì.`).catch(() => {});
    throw e;
  }
  const x = tested.result;
  const seconds = Math.round(tested.seconds);
  if (x.conflict || !x.check?.ok || !x.e2e || x.e2e.failed !== 0) {
    const text = failText({ numbers, tested });
    await mark(tested.heads, text);
    return { ok: true, result: 'FAIL', merged: [], base: tested.base, seconds, report: text };
  }
  return { ok: true, result: 'PASS', base: tested.base, seconds, e2e: x.e2e, ...(await mergeBatch({ client, tested, now, ...(sleep ? { sleep } : {}) })) };
}
