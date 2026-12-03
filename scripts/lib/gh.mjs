// Client GitHub REST mỏng, chạy qua `gh api` (đã có token + proxy trong phiên cloud).
// Không dùng GraphQL (bị chặn). Không thêm dependency.
import { execFile } from 'node:child_process';
import { PmError } from './errors.mjs';

export { PmError };
export const REPO = 'Shine201194/happy-farm';
/** Issue "📜 Rule Change Report" (D-034): mỗi PR đổi luật merge xong thì đăng một bình luận. */
export const RULE_REPORT_ISSUE = 104;

const defaultRun = (args) =>
  new Promise((resolve, reject) => {
    execFile('gh', args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${stderr || ''}${err.message}`.trim()));
      else resolve(stdout);
    });
  });

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 4xx là lỗi của yêu cầu (sai đường dẫn, hết quyền): thử lại vô ích.
const isPermanent = (msg) => /HTTP (4\d\d)|Not Found|Bad credentials|authentication/i.test(msg) && !/HTTP (408|429)/.test(msg);

/** transport(method, path, {body}) → dữ liệu JSON đã parse (hoặc null nếu 204). */
export function createGhTransport({ run = defaultRun, sleep = realSleep, attempts = 3 } = {}) {
  return async function transport(method, path, { body } = {}) {
    const args = ['api'];
    if (method !== 'GET') args.push('-X', method);
    args.push(path);
    if (body !== undefined && typeof body === 'object') for (const [k, v] of Object.entries(body)) for (const x of Array.isArray(v) ? v : [v]) args.push('-f', `${k}=${x}`);
    else if (body !== undefined) args.push('-f', `body=${body}`);
    let last;
    for (let i = 1; i <= attempts; i++) {
      try {
        const out = await run(args);
        if (!out || !out.trim()) return null;
        try {
          return JSON.parse(out);
        } catch {
          throw new PmError(`GitHub API trả về không phải JSON: ${method} ${path}: ${out.slice(0, 120)}`);
        }
      } catch (e) {
        if (e instanceof PmError) throw e;
        last = e;
        if (isPermanent(e.message)) break;
        if (i < attempts) await sleep(500 * 2 ** (i - 1));
      }
    }
    throw new PmError(`GitHub API lỗi: ${method} ${path}: ${last.message}`);
  };
}

/** Bọc transport thành client: get / getAll (phân trang) / patch. Test truyền transport giả. */
export function createClient(transport = createGhTransport()) {
  return {
    get: (path) => transport('GET', path),
    patch: (path, body) => transport('PATCH', path, { body }),
    post: (path, body) => transport('POST', path, { body }),
    put: (path, body) => transport('PUT', path, { body }),
    del: (path) => transport('DELETE', path),
    async getAll(path, { maxPages = 10, softCap = false } = {}) {
      const sep = path.includes('?') ? '&' : '?';
      const all = [];
      for (let page = 1; page <= maxPages; page++) {
        const items = await transport('GET', `${path}${sep}per_page=100&page=${page}`);
        if (!Array.isArray(items)) throw new PmError(`GitHub API trả về không phải mảng: ${path}`);
        all.push(...items);
        if (items.length < 100) return all;
      }
      if (softCap) return all;
      throw new PmError(`Kết quả quá ${maxPages} trang: ${path}`);
    },
  };
}
