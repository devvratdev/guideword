import { describe, expect, it, vi } from 'vitest';
import { describeError, isReadRequest, send } from '../../src/lib/http.js';

/** Minimal Response stand-in: status, text(), headers.get(). */
const reply = (status, body = {}, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  headers: { get: (h) => headers[h] ?? null },
});

describe('isReadRequest', () => {
  it('GET/HEAD and read-only POSTs are reads; writes are not', () => {
    expect(isReadRequest({})).toBe(true);
    expect(isReadRequest({ method: 'get' })).toBe(true);
    expect(isReadRequest({ method: 'POST', readOnly: true })).toBe(true);
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) expect(isReadRequest({ method })).toBe(false);
  });
});

describe('send', () => {
  it('retries a GET on 429 (Retry-After honoured, capped) and then succeeds', async () => {
    const requester = vi.fn().mockResolvedValueOnce(reply(429, {}, { 'Retry-After': '0' })).mockResolvedValueOnce(reply(200, { a: 1 }));
    const r = await send(requester, '/x');
    expect(requester).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ ok: true, status: 200, body: { a: 1 } });
  });
  it('never retries a write (POST/PUT/DELETE) on 429 or 503', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const requester = vi.fn().mockResolvedValue(reply(503, { message: 'busy' }));
      const r = await send(requester, '/x', { method, body: '{}' });
      expect(requester).toHaveBeenCalledTimes(1);
      expect(r).toMatchObject({ ok: false, status: 503 });
    }
  });
  it('retries a read-only POST (bulkfetch) and does not pass readOnly/timeoutMs to fetch', async () => {
    const requester = vi.fn().mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(200, { issues: [] }));
    await send(requester, '/bulk', { method: 'POST', body: '{}', readOnly: true, timeoutMs: 500 });
    expect(requester).toHaveBeenCalledTimes(2);
    const opts = requester.mock.calls[0][1];
    expect(opts).not.toHaveProperty('readOnly');
    expect(opts).not.toHaveProperty('timeoutMs');
    expect(opts.headers['Content-Type']).toBe('application/json');
  });
  it('a hanging call times out into a normal failed result (status 0), not an exception', async () => {
    const requester = vi.fn(() => new Promise(() => {}));
    const r = await send(requester, '/slow', { timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false, status: 0, body: null });
    expect(describeError(r)).toBe('Request timed out after 20 ms');
  });
  it('a network error becomes a failed result without leaking details', async () => {
    const requester = vi.fn().mockRejectedValue(new Error('ECONNRESET token=abc'));
    const r = await send(requester, '/x');
    expect(r).toMatchObject({ ok: false, status: 0 });
    expect(describeError(r)).not.toContain('token');
  });
  it('bad JSON → null body, text kept', async () => {
    const r = await send(vi.fn().mockResolvedValue(reply(200, 'not json')), '/x');
    expect(r).toMatchObject({ ok: true, body: null, text: 'not json' });
  });
});

describe('describeError', () => {
  it('uses Jira and Confluence error shapes and caps raw text at 200 chars', () => {
    expect(describeError({ status: 400, body: { errorMessages: ['Bad JQL'] } })).toBe('HTTP 400: Bad JQL');
    expect(describeError({ status: 400, body: { errors: { summary: 'Required' } } })).toBe('HTTP 400: Required');
    expect(describeError({ status: 404, body: { errors: [{ title: 'Not found' }] } })).toBe('HTTP 404: Not found');
    expect(describeError({ status: 500, body: null, text: 'x'.repeat(500) }).length).toBe('HTTP 500: '.length + 200);
  });
});
