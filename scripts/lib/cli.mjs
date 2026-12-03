// Khung chạy CLI chung: in JSON một dòng ra stdout; lỗi thì in thông điệp rõ ra stderr, JSON {ok:false,error}
// ra stdout, và thoát mã 1. Không bao giờ im lặng, không bao giờ thoát mã 0 khi lỗi.
import { pathToFileURL } from 'node:url';
import { PmError } from './errors.mjs';

export function isMain(metaUrl) {
  return Boolean(process.argv[1]) && metaUrl === pathToFileURL(process.argv[1]).href;
}

export async function cliMain(name, fn, { onError = {} } = {}) {
  try {
    const out = await fn();
    process.stdout.write(`${typeof out === 'string' ? out : JSON.stringify(out)}\n`);
  } catch (e) {
    const msg = e instanceof PmError ? e.message : `Lỗi bất ngờ (${e?.name ?? 'Error'}): ${e?.message ?? e}`;
    process.stderr.write(`${name}: LỖI: ${msg}\n`);
    process.stdout.write(`${JSON.stringify({ ok: false, error: msg, ...onError })}\n`);
    process.exitCode = 1;
  }
}

export async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

/** Chặn tham số lạ trước khi chạy (03/12: `pm-tick --help` từng chạy thật vì tham số bị bỏ qua). */
export function rejectUnknownArgs(name, args, allowed) {
  const bad = args.filter((a) => !allowed.includes(a));
  if (bad.length) throw new PmError(`${name} không nhận tham số ${bad.join(' ')} (chỉ nhận: ${allowed.join(' ') || 'không tham số'}); không chạy gì.`);
}
