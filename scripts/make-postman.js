// Writes postman/OOM_ESB_Mock.postman_collection.json: one request per sample, grouped by ESB module.
const fs = require('fs'); const path = require('path');
const ops = require('../src/ops'); const samples = require('../src/samples');
const groups = {};
samples.forEach(([name, act, payload], i) => {
  const op = ops.find((o) => o.name === name);
  (groups[op.module] = groups[op.module] || []).push({
    name: `${name} · ${act}`,
    request: { method: 'POST', header: [{ key: 'Content-Type', value: 'application/json' }, { key: 'USER_ID', value: '{{userId}}' }, { key: 'TOKEN_ID', value: '{{tokenId}}' }],
      url: { raw: `{{baseUrl}}${op.path}`, host: ['{{baseUrl}}'], path: op.path.split('/').filter(Boolean) },
      body: { mode: 'raw', raw: JSON.stringify({ header: { transactionId: '{{$timestamp}}', activityName: act, timeStamp: '2026-12-11T10:00:00',
        additionalInformation: [{ name: 'CHANNEL', value: 'mobileApp' }] }, requestPayload: payload }, null, 2) },
      description: `${op.interfaceId}${op.assumed ? ' · path assumed (no URL in Spec v4.7)' : ''}` },
  });
});
const col = { info: { name: 'OOM ESB mock', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: [{ key: 'baseUrl', value: 'http://localhost:8080' }, { key: 'userId', value: 'udxp_bff' }, { key: 'tokenId', value: 'mock-token-123' }],
  item: Object.entries(groups).map(([k, v]) => ({ name: k, item: v })) };
fs.mkdirSync(path.join(__dirname, '..', 'postman'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'postman', 'OOM_ESB_Mock.postman_collection.json'), JSON.stringify(col, null, 2));
console.log('Wrote postman collection with', samples.length, 'requests');
