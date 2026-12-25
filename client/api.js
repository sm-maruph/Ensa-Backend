// Optional browser adapter. Tokens are held in memory and never written to storage.
export function createEnsaClient(baseUrl, { onLoading = () => {}, timeout = 15000 } = {}) {
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname))
    throw Error('Use HTTPS');
  let token,
    pending = 0;
  const root = base.origin + '/api/v1';
  async function request(path, { method = 'GET', body, signal } = {}) {
    if (!path.startsWith('/') || path.includes('://')) throw Error('Expected API path');
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const deadline = AbortSignal.timeout(timeout);
    pending++;
    try {
      onLoading(pending);
      const res = await fetch(root + path, {
        method,
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload) {
        if (payload?.error?.code === 'SESSION_EXPIRED') token = undefined;
        throw Object.assign(new Error(payload?.error?.code ?? 'INVALID_RESPONSE'), {
          status: res.status,
          fields: payload?.error?.fields,
          requestId: res.headers.get('X-Request-Id'),
        });
      }
      return payload.data;
    } finally {
      onLoading(--pending);
    }
  }
  return {
    request,
    async login(email, password) {
      const data = await request('/auth/login', { method: 'POST', body: { email, password } });
      token = data.token;
      return data.user;
    },
    async logout() {
      try {
        await request('/auth/logout', { method: 'POST' });
      } finally {
        token = undefined;
      }
    },
  };
}
