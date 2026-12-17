/**
 * Verifies the call-embed action and the diagnostics flag: schema, generated code.
 *   BASE=http://127.0.0.1:8898 node e2e/call-embed-check.mjs
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8899';
const pass = [], fail = [];
const ok = (c, m) => (c ? pass : fail).push(m);
const api = (p, o) => fetch(BASE + p, o).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

const created = await api('/api/projects', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'call-embed', thoughtSpotHost: 'https://example.com', sdkVersion: '1.51.0' }),
});
const PID = created.body.projectId, TOKEN = created.body.editToken;
const auth = { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` };
const put = (path, page) => api(`/api/projects/${PID}/pages`, { method: 'PUT', headers: auth, body: JSON.stringify({ path, page }) });
const code = (flavor) => api(`/api/projects/${PID}/code?path=/&flavor=${flavor}`).then((r) => r.body?.code || '');
const button = (params) => ({ type: 'buttons', items: [{ label: 'x', actions: [{ type: 'call-embed', params }] }] });

const good = await put('/', {
  blocks: [
    { type: 'embed', embed: { type: 'liveboard', config: { liveboardId: 'abc' } } },
    button({ method: 'resetPreRender' }),
    button({ method: 'destroy', delay: '{{destroyDelay}}' }),
    button({ method: 'hidePreRender', delay: 250 }),
    { type: 'value', key: 'diag.switches', label: 'switches' },
  ],
});
ok(good.status === 200, `valid call-embed page is accepted (${good.status})`);
for (const [params, what] of [
  [{ method: 'eval' }, 'unknown method'],
  [{ method: 'destroy', delay: -1 }, 'negative delay'],
  [{ method: 'destroy', delay: 1.5 }, 'fractional delay'],
]) {
  const r = await put('/bad', { blocks: [button(params)] });
  ok(r.status === 400, `${what} is refused (${r.status})`);
}

const site = await api(`/api/projects/${PID}/config`, { headers: auth });
const cfg = { ...(site.body?.config || {}), diagnostics: true };
const saved = await api(`/api/projects/${PID}/config`, { method: 'PUT', headers: auth, body: JSON.stringify({ config: cfg }) });
ok(saved.status === 200, `diagnostics flag is accepted (${saved.status})`);
const bad = await api(`/api/projects/${PID}/config`, { method: 'PUT', headers: auth, body: JSON.stringify({ config: { ...cfg, diagnostics: 'yes' } }) });
ok(bad.status === 400, 'non-boolean diagnostics is refused');

const esm = await code('esm');
ok(/\w+\.resetPreRender\(\)/.test(esm), 'esm: resetPreRender() is emitted');
ok(/setTimeout\(\(\) => \{ \w+\.destroy\(\); \}, Number\(getVariable\("destroyDelay"\)\)\)/.test(esm), 'esm: delayed destroy reads the variable');
ok(/setTimeout\(\(\) => \{ \w+\.hidePreRender\(\); \}, 250\)/.test(esm), 'esm: numeric delay is emitted as-is');
const react = await code('react');
ok(/embedRef\.current\.resetPreRender\(\)/.test(react), 'react: resetPreRender() on the ref');

for (const m of pass) console.log('  ok  ', m);
for (const m of fail) console.log('  FAIL', m);
console.log(`\n${pass.length} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
