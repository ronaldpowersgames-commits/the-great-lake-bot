const path = require('node:path');
const express = require('express');
const { createAccountRouter } = require('../routes/account');
const { createVault } = require('../confluence/vault');
const { createActionCenterRouter } = require('../action-center/router');

const owners = { first: '3a0bf2df-300a-4444-8bac-b4d0197ec641', second: '3a0bf2df-300a-4444-8bac-b4d0197ec642' };
const instant = '2026-12-04T15:00:00.000Z';

async function fixture({ rows = [], extract = async () => [], now = () => new Date(instant), failStorage = () => false } = {}) {
  const app = express();
  app.use(express.json());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const fakeFetch = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/auth/v1/user') {
      const token = init.headers?.Authorization?.slice('Bearer '.length);
      const id = owners[token];
      return id ? Response.json({ id, email: token + '@example.net', email_confirmed_at: instant,
        user_metadata: { name: token === 'first' ? 'Alex' : 'Casey' } }) : Response.json({}, { status: 401 });
    }
    if (pathname !== '/rest/v1/lake_confluence' || failStorage(init.method)) return Response.json({}, { status: 503 });
    if (init.method === 'POST') {
      const row = JSON.parse(init.body);
      if (rows.some(item => item.owner === row.owner && item.bucket === row.bucket && item.id === row.id)) {
        return Response.json({}, { status: 409 });
      }
      rows.push(row);
      return Response.json([row], { status: 201 });
    }
    const matches = rows.filter(row => [...searchParams.entries()].filter(([, value]) =>
      value.startsWith('eq.')).every(([key, value]) => row[key] === value.slice(3)));
    if (init.method === 'PATCH') {
      matches.forEach(row => Object.assign(row, JSON.parse(init.body)));
    }
    return Response.json(matches);
  };
  const env = {
    APP_ORIGIN: base, SUPABASE_URL: 'https://lake.example', CONFLUENCE_SUPABASE_SECRET: 'server-key',
    CONFLUENCE_ENCRYPTION_KEY: Buffer.alloc(32, 14).toString('base64url')
  };
  const vault = createVault(env, fakeFetch);
  const account = createAccountRouter({ url: env.SUPABASE_URL, key: 'public', appOrigin: base,
    fetchImpl: fakeFetch, syncVault: vault });
  app.use('/account', account);
  app.use('/action-center', createActionCenterRouter({ authenticate: account.useSession, env, vault, extract, now }));
  app.use(express.static(path.resolve(__dirname, '../public')));
  const seed = '<script src="/action-center-entry.js"></script>';
  app.get('/test-evidence', (_req, res) => res.type('html').send(seed));
  const close = () => new Promise(resolve => server.close(resolve));

  async function api(route = '', { session = 'first', method, body, headers } = {}) {
    const response = await fetch(base + '/action-center' + route, {
      method: method || (body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(session && { Cookie: 'lake-access=' + session }),
        ...(body !== undefined && { 'Content-Type': 'application/json', 'X-Lake-Action-Center': '1',
          'X-Lake-Owner': owners[session] || 'none', Origin: base }),
        ...headers
      },
      ...(body !== undefined && { body: JSON.stringify(body) })
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }
  return { base, api, close, rows };
}

module.exports = { fixture, owners, instant };
