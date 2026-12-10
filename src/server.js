const express = require('express');
const { q } = require('./lib/db');
const { EsbError, parse, ok, err } = require('./lib/esb');
const ops = require('./ops');

const app = express();
app.use(express.json({ limit: '8mb' }));

const AUTH = (process.env.MOCK_AUTH || 'on') !== 'off';
const USER = process.env.ESB_USER_ID || 'udxp_bff';
const TOKEN = process.env.ESB_TOKEN_ID || 'mock-token-123';
const LATENCY = Number(process.env.MOCK_LATENCY_MS || 0);

// Group operations by path: a path can host several operations, picked by header.activityName
// (the spec gives Update/RemoveDirectDebit the canceldirectdebit URL, so that path dispatches three operations).
const byPath = new Map();
for (const op of ops) for (const p of [op.path, op.alsoOn].filter(Boolean)) {
  if (!byPath.has(p)) byPath.set(p, []);
  byPath.get(p).push(op);
}

function audit(txId, op, act, http, code) {
  q('INSERT INTO api_audit (transaction_id,operation,activity_name,http_status,result_code) VALUES (?,?,?,?,?)', [txId, op, act, http, code]).catch(() => {});
}

for (const [path, group] of byPath) {
  app.post(path, async (req, res) => {
    if (LATENCY) await new Promise((r) => setTimeout(r, LATENCY));
    const header = (req.body && req.body.header) || {};
    const txId = header.transactionId || null;
    let op = group[0];
    try {
      if (AUTH && (req.get('USER_ID') !== USER || req.get('TOKEN_ID') !== TOKEN)) {
        audit(txId, op.name, header.activityName, 401, 'AUTH');
        return res.status(401).json(err(op, txId, '10010', 'Invalid USER_ID or TOKEN_ID'));
      }
      if (!txId) throw new EsbError('MANDATORY', 'header.transactionId is required');
      const act = header.activityName || (group.length === 1 && op.activities.length === 1 ? op.activities[0] : undefined);
      if (!act) throw new EsbError('MANDATORY', `header.activityName is required: ${group.flatMap((o) => o.activities).join(', ')}`);
      op = group.find((o) => o.activities.includes(act));
      if (!op) { op = group[0]; throw new EsbError('INVALID', `activityName ${act} is not valid here. Use: ${group.flatMap((o) => o.activities).join(', ')}`); }
      const out = await op.handler({ r: parse(req.body), activity: act, txId });
      audit(txId, op.name, act, 200, '0');
      res.status(200).json(ok(op, txId, out));
    } catch (e) {
      if (e instanceof EsbError) { audit(txId, op.name, header.activityName, e.http, e.code); return res.status(e.http).json(err(op, txId, e.code, e.message)); }
      console.error(e);
      audit(txId, op.name, header.activityName, 520, '99999');
      res.status(520).json(err(op, txId, '99999', 'System error: ' + (e.code || e.message)));
    }
  });
}

app.get('/health', async (_req, res) => {
  try { await q('SELECT 1'); res.json({ status: 'UP', db: 'UP', operations: ops.length }); }
  catch (e) { res.status(503).json({ status: 'DOWN', db: e.code || e.message }); }
});

app.get(['/', '/catalog'], (_req, res) => res.json({
  name: 'OOM ESB mock', operations: ops.map((o) => ({ operation: o.name, method: 'POST', path: o.path,
    ...(o.alsoOn ? { alsoOn: o.alsoOn } : {}), activityNames: o.activities, interfaceId: o.interfaceId,
    backendInSpec: o.sb, pathSource: o.assumed ? 'assumed (no URL in Spec v4.7)' : 'ESB Spec v4.7' })),
}));

app.get('/audit', async (req, res) => res.json(await q('SELECT * FROM api_audit ORDER BY id DESC LIMIT ?', [Number(req.query.limit || 50)])));

app.use((req, res) => res.status(404).json({ error: { errorCode: '404', errorMessage: `No operation at ${req.method} ${req.path}. See GET /catalog` } }));

const port = Number(process.env.PORT || 8080);
if (require.main === module) app.listen(port, () => console.log(`OOM ESB mock on :${port} with ${ops.length} operations (auth ${AUTH ? 'on' : 'off'})`));
module.exports = app;
