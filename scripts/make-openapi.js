// Builds openapi/openapi.yaml and openapi/openapi.json (OpenAPI 3.0.3) for all 36 ESB operations.
// Request examples come from src/samples.js; response examples are captured live from a running mock.
// Usage: BASE_URL=http://localhost:8080 node scripts/make-openapi.js   (reload data first: npm run db:init)
const fs = require('fs');
const path = require('path');
const ops = require('../src/ops');
const samples = require('../src/samples');

const BASE = process.env.BASE_URL || 'http://localhost:8080';
const PUBLIC = process.env.PUBLIC_URL || 'https://oom-esb-mock.onrender.com';
const H = { 'Content-Type': 'application/json', USER_ID: 'udxp_bff', TOKEN_ID: process.env.ESB_TOKEN_ID || 'mock-token-123' };

// ---- field discovery: names passed to r.get()/r.need() in the handler and in the module helpers it calls
const srcDir = path.join(__dirname, '..', 'src', 'ops');
const helpers = {};
for (const f of fs.readdirSync(srcDir)) {
  const s = fs.readFileSync(path.join(srcDir, f), 'utf8');
  for (const m of s.matchAll(/(?:async\s+)?function\s+(\w+)\s*\([^)]*\)\s*\{|const\s+(\w+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g)) {
    const name = m[1] || m[2]; const start = m.index; let depth = 0, i = s.indexOf('{', start); if (i < 0) continue;
    if (m[2] && s.slice(start, s.indexOf('\n', start)).indexOf('{') < 0) { helpers[`${f}:${name}`] = s.slice(start, s.indexOf('\n', start)); continue; }
    for (let j = i; j < s.length; j++) { if (s[j] === '{') depth++; else if (s[j] === '}' && --depth === 0) { helpers[`${f}:${name}`] = s.slice(start, j + 1); break; } }
  }
}
function fieldsOf(op) {
  let code = op.handler.toString();
  const file = Object.keys(helpers).filter((k) => new RegExp(`\\b${k.split(':')[1]}\\s*\\(`).test(code));
  for (const k of file) code += '\n' + helpers[k];
  const pick = (re) => [...code.matchAll(re)].map((m) => m[1].split(',').map((x) => x.trim().replace(/^['"`]|['"`]$/g, '')).filter((x) => /^[A-Za-z_]+$/.test(x)));
  const need = pick(/\.need\(([^)]*)\)/g), get = pick(/\.get\(([^)]*)\)/g);
  const mand = need.map((g) => g.join(' | '));
  const opt = [...new Set(get.map((g) => g.join(' | ')))].filter((g) => !mand.includes(g));
  return { mandatory: [...new Set(mand)], optional: opt };
}

// ---- live capture
async function call(op, activityName, requestPayload, i, headers = H) {
  const body = { header: { transactionId: String(2000000 + i), activityName, timeStamp: '2026-12-11T09:00:00',
    additionalInformation: [{ name: 'CHANNEL', value: 'mobileApp' }] }, requestPayload };
  const r = await fetch(BASE + op.path, { method: 'POST', headers, body: JSON.stringify(body) });
  return { body, status: r.status, json: await r.json() };
}
const trim = (v, d = 0) => {
  if (Array.isArray(v)) return v.slice(0, 2).map((x) => trim(x, d + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'content' && typeof x === 'string' ? x.slice(0, 40) + '…' : trim(x, d + 1)]));
  return v;
};

const errSchema = { $ref: '#/components/schemas/ErrorResponse' };
(async () => {
  const byPath = new Map();
  for (const op of ops) for (const p of [op.path, op.alsoOn].filter(Boolean)) { if (!byPath.has(p)) byPath.set(p, []); byPath.get(p).push(op); }
  const live = {}; let i = 0;
  for (const [name, act, payload] of samples) {
    const op = ops.find((o) => o.name === name);
    const res = await call(op, act, payload, i++);
    if (res.status !== 200) throw new Error(`${name}/${act} returned ${res.status}: ${JSON.stringify(res.json)}`);
    (live[name] ||= []).push({ act, req: res.body, res: trim(res.json) });
  }
  const probe = ops.find((o) => o.name === 'RetrieveCustomerSubscriptions');
  const eMand = (await call(probe, 'RETRIEVE_CUSTOMER_SUBSCRIPTIONS', {}, 900)).json;
  const eNF = (await call(probe, 'RETRIEVE_CUSTOMER_SUBSCRIPTIONS', { MSISDN: '96891999999' }, 901)).json;
  const eInv = (await call(probe, 'NOT_AN_ACTIVITY', { MSISDN: '96891000002' }, 902)).json;
  const eAuth = (await call(probe, 'RETRIEVE_CUSTOMER_SUBSCRIPTIONS', { MSISDN: '96891000002' }, 903, { ...H, TOKEN_ID: 'wrong' })).json;

  const tagOf = (op) => op.module.replace(/-app$/, '');
  const paths = {};
  for (const [p, group] of byPath) {
    const shared = group.length > 1;
    const acts = group.flatMap((o) => o.activities);
    const examples = {};
    const respExamples = {};
    for (const o of group) for (const s of live[o.name] || []) {
      examples[`${o.name}_${s.act}`] = { summary: `${o.name} · ${s.act}`, value: s.req };
      respExamples[`${o.name}_${s.act}`] = { summary: `${o.name} · ${s.act}`, value: s.res };
    }
    const desc = group.map((o) => {
      const f = fieldsOf(o);
      return [`**${o.name}**${o.assumed ? ' _(path assumed: not given in the ESB API list)_' : ''}`,
        `- interfaceId: \`${o.interfaceId}\``, `- activityName: ${o.activities.map((a) => `\`${a}\``).join(', ')}`,
        `- Southbound system(s) mocked: ${o.sb}`,
        f.mandatory.length ? `- Mandatory fields: ${f.mandatory.map((x) => `\`${x}\``).join(', ')}` : '- Mandatory fields: see activity notes / identifier rules',
        f.optional.length ? `- Optional / alternative fields: ${f.optional.map((x) => `\`${x}\``).join(', ')}` : ''].filter(Boolean).join('\n');
    }).join('\n\n');
    paths[p] = { post: {
      tags: [tagOf(group[0])],
      operationId: shared ? 'DirectDebitMaintenance' : group[0].name,
      summary: shared ? group.map((o) => o.name).join(' / ') : `${group[0].name} (${acts.join(', ')})`,
      description: `${shared ? 'This path hosts several operations; header.activityName selects the operation.\n\n' : ''}${desc}\n\nField names in requestPayload are matched case- and underscore-insensitively, either as plain JSON keys or as \`additionalInformation\` name/value pairs.`,
      parameters: [{ $ref: '#/components/parameters/UserId' }, { $ref: '#/components/parameters/TokenId' }],
      requestBody: { required: true, content: { 'application/json': {
        schema: { allOf: [{ $ref: '#/components/schemas/EsbRequest' }, { type: 'object', properties: { header: { type: 'object', properties: { activityName: { type: 'string', enum: acts } } } } }] },
        examples } } },
      responses: {
        200: { description: 'Success. RESPONSE_CODE 0.', content: { 'application/json': { schema: { $ref: '#/components/schemas/SuccessResponse' }, examples: respExamples } } },
        401: { description: 'USER_ID / TOKEN_ID missing or wrong (errorCode 10010).', content: { 'application/json': { schema: errSchema, example: eAuth } } },
        409: { description: 'Business error: 10001 mandatory missing, 10003 invalid value or activityName, 10012 not found, 10013 business rule failed.',
          content: { 'application/json': { schema: errSchema, examples: { mandatory: { value: eMand }, invalidActivity: { value: eInv }, notFound: { value: eNF } } } } },
        520: { description: 'System error (errorCode 99999), e.g. database unreachable.', content: { 'application/json': { schema: errSchema } } },
      },
    } };
  }

  const tags = [...new Set(ops.map(tagOf))].map((t) => ({ name: t, description: `${t}-app module` }));
  const spec = {
    openapi: '3.0.3',
    info: { title: 'Ooredoo Oman ESB southbound APIs: mock (UDXP)', version: '1.0.0',
      description: 'Mock of the 36 Oman TIBCO ESB REST/JSON operations used by the UDXP BFF, backed by a TiDB (MySQL-compatible) database with fictional test data. '
        + 'Every operation is `POST` with the ESB envelope `{ header, requestPayload }`; `header.activityName` selects the behaviour. '
        + 'Success is HTTP 200 with `RESPONSE_CODE` 0; business errors are HTTP 409; system errors HTTP 520.\n\n'
        + 'Paths marked "assumed" are not in the ESB API list and were inferred from the module naming; confirm with the ESB team before coding against them.' },
    servers: [{ url: PUBLIC, description: 'Public mock on Render (free tier: first call after 15 min idle takes ~1 min)' }, { url: 'http://localhost:8080', description: 'Local (docker compose up / npm start)' }],
    tags,
    paths: {
      '/health': { get: { tags: ['ops'], summary: 'Liveness and database check', security: [], responses: { 200: { description: 'UP', content: { 'application/json': { example: { status: 'UP', db: 'UP', operations: 36 } } } }, 503: { description: 'Database down' } } } },
      '/catalog': { get: { tags: ['ops'], summary: 'List of operations, paths and activity names', security: [], responses: { 200: { description: 'Catalog' } } } },
      ...paths },
    components: {
      parameters: {
        UserId: { name: 'USER_ID', in: 'header', required: true, schema: { type: 'string', example: 'udxp_bff' }, description: 'ESB consumer id' },
        TokenId: { name: 'TOKEN_ID', in: 'header', required: true, schema: { type: 'string' }, description: 'ESB token. On Render: the ESB_TOKEN_ID environment value. Locally: mock-token-123.' },
      },
      schemas: {
        NameValue: { type: 'object', required: ['name', 'value'], properties: { name: { type: 'string' }, value: {} } },
        EsbHeader: { type: 'object', required: ['transactionId', 'activityName'], properties: {
          transactionId: { type: 'string', pattern: '^[0-9]+$', description: 'Numeric string, unique per call (the real ESB rejects non-integers)', example: '1000001' },
          activityName: { type: 'string', description: 'Selects the operation behaviour on this path' },
          timeStamp: { type: 'string', example: '2026-12-11T09:00:00' },
          additionalInformation: { type: 'array', items: { $ref: '#/components/schemas/NameValue' }, example: [{ name: 'CHANNEL', value: 'mobileApp' }] } } },
        EsbRequest: { type: 'object', required: ['header'], properties: { header: { $ref: '#/components/schemas/EsbHeader' },
          requestPayload: { type: 'object', additionalProperties: true, description: 'Fields as JSON keys and/or additionalInformation name/value pairs' } } },
        ResponseHeader: { type: 'object', properties: { interfaceId: { type: 'string' }, transactionId: { type: 'string' }, timeStamp: { type: 'string' } } },
        SuccessResponse: { type: 'object', properties: { header: { $ref: '#/components/schemas/ResponseHeader' }, responsePayload: { type: 'object', additionalProperties: true },
          additionalInformation: { type: 'array', items: { $ref: '#/components/schemas/NameValue' } } } },
        ErrorResponse: { type: 'object', properties: { header: { $ref: '#/components/schemas/ResponseHeader' },
          error: { type: 'object', properties: { errorCode: { type: 'string', enum: ['10001', '10003', '10010', '10012', '10013', '99999'] }, errorMessage: { type: 'string' } } },
          additionalInformation: { type: 'array', items: { $ref: '#/components/schemas/NameValue' } } } },
      },
    },
  };
  const out = path.join(__dirname, '..', 'openapi');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'openapi.json'), JSON.stringify(spec, null, 2));
  fs.writeFileSync(path.join(out, 'openapi.yaml'), toYaml(spec));
  console.log(`openapi: ${Object.keys(paths).length} ESB paths, ${ops.length} operations, ${samples.length} request examples`);
})().catch((e) => { console.error(e); process.exit(1); });

// Minimal YAML writer (no dependency): JSON-compatible YAML with quoted strings where needed.
function toYaml(v, ind = '') {
  const q = (s) => (/^[A-Za-z0-9_./ -]+$/.test(s) && !/^(true|false|null|yes|no|on|off|~|[-0-9.]+)$/i.test(s) && !/^[ -]|[ ]$|: | #/.test(s) ? s : JSON.stringify(s));
  const key = (k) => (/^[A-Za-z0-9_$./-]+$/.test(k) && !/^[0-9]+$/.test(k) ? k : JSON.stringify(k));
  const scalar = (x) => (x === null ? 'null' : typeof x === 'string' ? (x.includes('\n') ? null : q(x)) : String(x));
  const block = (s, i) => '|-\n' + s.split('\n').map((l) => i + '  ' + l).join('\n');
  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    return v.map((x) => {
      if (x && typeof x === 'object' && Object.keys(x).length) return `${ind}- ` + toYaml(x, ind + '  ').trimStart();
      const s = typeof x === 'string' && x.includes('\n') ? block(x, ind) : (x && typeof x === 'object' ? (Array.isArray(x) ? '[]' : '{}') : scalar(x));
      return `${ind}- ${s}`;
    }).join('\n');
  }
  if (v && typeof v === 'object') {
    const ks = Object.keys(v); if (!ks.length) return '{}';
    return ks.map((k) => {
      const x = v[k];
      if (x && typeof x === 'object' && (Array.isArray(x) ? x.length : Object.keys(x).length)) return `${ind}${key(k)}:\n${toYaml(x, ind + '  ')}`;
      if (x && typeof x === 'object') return `${ind}${key(k)}: ${Array.isArray(x) ? '[]' : '{}'}`;
      if (typeof x === 'string' && x.includes('\n')) return `${ind}${key(k)}: ${block(x, ind)}`;
      return `${ind}${key(k)}: ${scalar(x)}`;
    }).join('\n');
  }
  return scalar(v);
}
