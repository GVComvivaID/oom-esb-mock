const { q, one } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

function range(r) { return [r.get('FROM_DATE', 'fromDate', 'START_DATE') || '2000-01-01', r.get('TO_DATE', 'toDate', 'END_DATE') || '2999-12-31']; }
async function m(r) { const v = msisdn(r.need('MSISDN', 'SUBSCRIBER_NUMBER')); if (!(await one('SELECT 1 x FROM subscriptions WHERE msisdn=?', [v]))) throw new EsbError('NOT_FOUND', `No subscriber for ${v}`); return v; }
const page = (r) => [Math.min(Number(r.get('LIMIT', 'PAGE_SIZE') || 50), 200), Number(r.get('OFFSET') || 0)];

module.exports = [
  {
    name: 'RetrieveUsageHistory', module: 'usagemgmt-app', interfaceId: 'UsageMgmt.RetrieveUsageHistory.ReqResp.REST',
    path: '/usagemgmt-app/v1/usage/history/retrieve', activities: ['RETRIEVE_USAGE_HISTORY'], sb: 'NGCRS',
    async handler({ r }) {
      const v = await m(r); const [f, t] = range(r); const type = r.get('USAGE_TYPE', 'usageType'); const [lim, off] = page(r);
      if (type && !['DATA', 'VOICE', 'SMS'].includes(String(type).toUpperCase())) throw new EsbError('INVALID', 'USAGE_TYPE must be DATA, VOICE or SMS');
      const rows = await q(`SELECT usage_type usageType, destination, quantity, unit, charge, started_at startTime FROM usage_records
        WHERE msisdn=? AND DATE(started_at) BETWEEN ? AND ? ${type ? 'AND usage_type=?' : ''} ORDER BY started_at DESC LIMIT ? OFFSET ?`,
        [v, f, t, ...(type ? [String(type).toUpperCase()] : []), lim, off]);
      return { msisdn: v, fromDate: f, toDate: t, records: rows, count: rows.length };
    },
  },
  {
    name: 'RetrieveRechargeHistory', module: 'usagemgmt-app', interfaceId: 'UsageMgmt.RetrieveRechargeHistory.ReqResp.REST',
    path: '/usagemgmt-app/v1/recharge/history/retrieve', activities: ['RETRIEVE_RECHARGE_HISTORY'], sb: 'NGCRS',
    async handler({ r }) {
      const v = await m(r); const [f, t] = range(r); const [lim, off] = page(r);
      const rows = await q('SELECT amount, method, recharged_at rechargeTime FROM recharges WHERE msisdn=? AND DATE(recharged_at) BETWEEN ? AND ? ORDER BY recharged_at DESC LIMIT ? OFFSET ?', [v, f, t, lim, off]);
      return { msisdn: v, recharges: rows, currency: 'OMR' };
    },
  },
  {
    name: 'RetrievePurchaseHistory', module: 'usagemgmt-app', interfaceId: 'UsageMgmt.RetrievePurchaseHistory.ReqResp.REST',
    path: '/usagemgmt-app/v1/purchase/history/retrieve', activities: ['RETRIEVE_PURCHASE_HISTORY'], sb: 'NGCRS',
    async handler({ r }) {
      const v = await m(r); const [f, t] = range(r); const [lim, off] = page(r);
      const rows = await q(`SELECT p.product_id productId, pr.name_en productName, p.amount, p.channel, p.purchased_at purchaseTime FROM purchases p
        JOIN products pr ON pr.product_id=p.product_id WHERE p.msisdn=? AND DATE(p.purchased_at) BETWEEN ? AND ? ORDER BY p.purchased_at DESC LIMIT ? OFFSET ?`, [v, f, t, lim, off]);
      return { msisdn: v, purchases: rows, currency: 'OMR' };
    },
  },
];
