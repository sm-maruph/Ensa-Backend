import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnsaClient } from '../client/api.js';
test('browser client tracks concurrent loading, errors, cancellation and authentication', async (t) => {
  const counts = [];
  const api = createEnsaClient('https://api.example.org', { onLoading: (n) => counts.push(n) });
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (opts.signal.aborted) throw opts.signal.reason;
    if (url.endsWith('/auth/login'))
      return Response.json({ data: { token: 'test-token', user: { name: 'Tester' } } });
    assert.equal(opts.headers.Authorization, 'Bearer test-token');
    if (url.endsWith('/fail'))
      return Response.json({ error: { code: 'VERSION_CONFLICT' } }, { status: 409 });
    return Response.json({ data: { ready: true } });
  });
  await api.login('test@example.org', 'temporary');
  const results = await Promise.allSettled([api.request('/me'), api.request('/fail')]);
  assert.equal(results[1].reason.status, 409);
  await assert.rejects(api.request('/cancel', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.deepEqual(counts, [1, 0, 1, 2, 1, 0, 1, 0]);
});
