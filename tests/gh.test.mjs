import { describe, expect, it } from 'vitest';
import { createClient, createGhTransport, PmError } from '../scripts/lib/gh.mjs';

const noSleep = async () => {};

describe('createGhTransport', () => {
  it('gọi gh api với đúng đối số và parse JSON', async () => {
    const calls = [];
    const t = createGhTransport({ run: async (args) => { calls.push(args); return '{"a":1}'; }, sleep: noSleep });
    expect(await t('GET', 'repos/x/y/issues/1')).toEqual({ a: 1 });
    expect(calls[0]).toEqual(['api', 'repos/x/y/issues/1']);
  });
  it('PATCH gửi body bằng -f', async () => {
    const calls = [];
    const t = createGhTransport({ run: async (args) => { calls.push(args); return '{}'; }, sleep: noSleep });
    await t('PATCH', 'repos/x/y/issues/1', { body: 'xin chào' });
    expect(calls[0]).toEqual(['api', '-X', 'PATCH', 'repos/x/y/issues/1', '-f', 'body=xin chào']);
  });
  it('stdout rỗng thì trả null', async () => {
    const t = createGhTransport({ run: async () => '', sleep: noSleep });
    expect(await t('GET', 'p')).toBeNull();
  });
  it('thử lại khi lỗi tạm thời rồi thành công', async () => {
    let n = 0;
    const t = createGhTransport({ run: async () => { if (++n < 3) throw new Error('HTTP 502 Bad Gateway'); return '[]'; }, sleep: noSleep });
    expect(await t('GET', 'p')).toEqual([]);
    expect(n).toBe(3);
  });
  it('lỗi tạm thời kéo dài thì ném PmError rõ ràng sau 3 lần', async () => {
    let n = 0;
    const t = createGhTransport({ run: async () => { n++; throw new Error('connection reset'); }, sleep: noSleep });
    await expect(t('GET', 'repos/x/y/pulls')).rejects.toThrow(/GitHub API lỗi.*GET repos\/x\/y\/pulls.*connection reset/s);
    expect(n).toBe(3);
  });
  it('lỗi 4xx không thử lại', async () => {
    let n = 0;
    const t = createGhTransport({ run: async () => { n++; throw new Error('gh: Not Found (HTTP 404)'); }, sleep: noSleep });
    await expect(t('GET', 'p')).rejects.toBeInstanceOf(PmError);
    expect(n).toBe(1);
  });
  it('JSON hỏng thì báo lỗi, không im lặng', async () => {
    const t = createGhTransport({ run: async () => '<html>', sleep: noSleep });
    await expect(t('GET', 'p')).rejects.toThrow(/không phải JSON/);
  });
});

describe('createClient.getAll', () => {
  const page = (start, n) => Array.from({ length: n }, (_, i) => ({ id: start + i }));
  it('gom nhiều trang tới khi trang cuối chưa đầy', async () => {
    const seen = [];
    const c = createClient(async (m, path) => {
      seen.push(path);
      const p = Number(/&page=(\d+)/.exec(path)[1]);
      return p === 1 ? page(0, 100) : page(100, 7);
    });
    const all = await c.getAll('repos/x/y/issues?state=all');
    expect(all).toHaveLength(107);
    expect(seen).toEqual(['repos/x/y/issues?state=all&per_page=100&page=1', 'repos/x/y/issues?state=all&per_page=100&page=2']);
  });
  it('trả mảng rỗng với kết quả rỗng', async () => {
    const c = createClient(async () => []);
    expect(await c.getAll('p?x=1')).toEqual([]);
  });
  it('quá số trang tối đa thì ném lỗi (trừ khi softCap)', async () => {
    const c = createClient(async () => page(0, 100));
    await expect(c.getAll('p?x=1', { maxPages: 2 })).rejects.toThrow(/quá 2 trang/);
    expect(await c.getAll('p?x=1', { maxPages: 2, softCap: true })).toHaveLength(200);
  });
  it('API trả không phải mảng thì ném lỗi', async () => {
    const c = createClient(async () => ({ message: 'x' }));
    await expect(c.getAll('p?x=1')).rejects.toThrow(/không phải mảng/);
  });
});

describe('POST / PUT / body dạng object (#78)', () => {
  it('POST gửi body chuỗi bằng -f body=', async () => {
    const calls = [];
    const t = createGhTransport({ run: async (args) => { calls.push(args); return '{}'; }, sleep: noSleep });
    await t('POST', 'repos/x/y/issues/1/comments', { body: 'chào' });
    expect(calls[0]).toEqual(['api', '-X', 'POST', 'repos/x/y/issues/1/comments', '-f', 'body=chào']);
  });
  it('PUT với object: mỗi khóa một cặp -f', async () => {
    const calls = [];
    const t = createGhTransport({ run: async (args) => { calls.push(args); return '{}'; }, sleep: noSleep });
    await t('PUT', 'repos/x/y/pulls/1/merge', { body: { merge_method: 'squash', sha: 'abc' } });
    expect(calls[0]).toEqual(['api', '-X', 'PUT', 'repos/x/y/pulls/1/merge', '-f', 'merge_method=squash', '-f', 'sha=abc']);
  });
  it('client.post / client.put gọi transport đúng phương thức', async () => {
    const seen = [];
    const c = createClient(async (m, p, o) => { seen.push([m, p, o?.body]); return {}; });
    await c.post('p1', 'b');
    await c.put('p2', { a: 1 });
    expect(seen).toEqual([['POST', 'p1', 'b'], ['PUT', 'p2', { a: 1 }]]);
  });
});

describe('client.del', () => {
  it('DELETE không body', async () => {
    const seen = [];
    const c = createClient(async (m, p, o) => { seen.push([m, p, o]); return null; });
    await c.del('repos/x/y/issues/1/labels/a');
    expect(seen).toEqual([['DELETE', 'repos/x/y/issues/1/labels/a', undefined]]);
  });
});

describe('body object có mảng', () => {
  it('mỗi phần tử một cặp -f key=v', async () => {
    const calls = [];
    const t = createGhTransport({ run: async (args) => { calls.push(args); return '{}'; }, sleep: noSleep });
    await t('POST', 'p', { body: { 'reviewers[]': ['a', 'b'] } });
    expect(calls[0]).toEqual(['api', '-X', 'POST', 'p', '-f', 'reviewers[]=a', '-f', 'reviewers[]=b']);
  });
});
