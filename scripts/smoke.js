// Calls every sample request against a running mock and prints one line per call.
// Usage: BASE_URL=http://localhost:8080 node scripts/smoke.js
const ops = require('../src/ops');
const samples = require('../src/samples');
const BASE = process.env.BASE_URL || 'http://localhost:8080';
const H = { 'Content-Type': 'application/json', USER_ID: process.env.ESB_USER_ID || 'udxp_bff', TOKEN_ID: process.env.ESB_TOKEN_ID || 'mock-token-123' };
(async () => {
  let pass = 0, fail = 0; const seen = new Set();
  for (const [i, [name, activityName, requestPayload]] of samples.entries()) {
    const op = ops.find((o) => o.name === name);
    const body = { header: { transactionId: String(1000000 + i), activityName, timeStamp: new Date().toISOString().slice(0, 19),
      additionalInformation: [{ name: 'CHANNEL', value: 'mobileApp' }] }, requestPayload };
    const r = await fetch(BASE + op.path, { method: 'POST', headers: H, body: JSON.stringify(body) });
    const j = await r.json(); const good = r.status === 200; good ? pass++ : fail++; seen.add(name);
    const info = good ? JSON.stringify(j.responsePayload).slice(0, 90) : `${j.error.errorCode} ${j.error.errorMessage}`;
    console.log(`${good ? 'PASS' : 'FAIL'} ${r.status} ${name.padEnd(32)} ${activityName.padEnd(44)} ${info}`);
  }
  console.log(`\n${pass} passed, ${fail} failed, ${seen.size} of ${ops.length} operations exercised`);
  process.exit(fail ? 1 : 0);
})();
