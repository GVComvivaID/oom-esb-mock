const { q, one } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');
const { account } = require('./billing');

async function dd(r) {
  const a = await account(r);
  const d = await one("SELECT * FROM direct_debits WHERE account_number=? AND status='ACTIVE'", [a.account_number]);
  if (!d) throw new EsbError('NOT_FOUND', `No active direct debit on ${a.account_number}`);
  return d;
}
const ddOut = (d) => ({ directDebitId: d.dd_id, accountNumber: d.account_number, card: d.card_masked, debitDay: d.debit_day, amountLimit: d.amount_limit, currency: 'OMR', status: d.status });
const DD = '/payment-app/directdebitservices';

module.exports = [
  {
    name: 'RetrievePaymentDetails', module: 'paymentmgmt-app', interfaceId: 'PaymentMgmt.RetrievePaymentDetails.ReqResp.REST',
    path: '/paymentmgmt-app/v1/transaction/details/retrieve', activities: ['RETRIEVE_PAYMENT_HISTORY', 'RECEIVALBLE_AGE_HISTORY'], sb: 'DCBS',
    async handler({ r, activity }) {
      const a = await account(r);
      if (activity === 'RECEIVALBLE_AGE_HISTORY') {
        const rows = await q(`SELECT CASE WHEN DATEDIFF(CURDATE(),due_date)<=0 THEN 'CURRENT' WHEN DATEDIFF(CURDATE(),due_date)<=30 THEN '1-30'
          WHEN DATEDIFF(CURDATE(),due_date)<=60 THEN '31-60' ELSE '60+' END bucket, SUM(outstanding) amount FROM bills WHERE account_number=? AND outstanding>0 GROUP BY bucket`, [a.account_number]);
        return { accountNumber: a.account_number, ageing: rows };
      }
      const from = r.get('FROM_DATE', 'fromDate') || '2000-01-01'; const to = r.get('TO_DATE', 'toDate') || '2999-12-31';
      const rows = await q(`SELECT payment_id paymentId, msisdn, amount, method, channel, reference, paid_at paidAt FROM payments
        WHERE (account_number=? OR msisdn IN (SELECT msisdn FROM subscriptions WHERE account_number=?)) AND DATE(paid_at) BETWEEN ? AND ? ORDER BY paid_at DESC`, [a.account_number, a.account_number, from, to]);
      return { accountNumber: a.account_number, payments: rows };
    },
  },
  {
    name: 'GetDirectDebitInfo', module: 'payment-app', interfaceId: 'Payment.DirectDebitServices.ReqResp.REST',
    path: `${DD}/getdirectdebitinfo`, assumed: true, activities: ['GET_DIRECT_DEBIT_INFO'], sb: 'CSI/DCBS',
    async handler({ r }) { return ddOut(await dd(r)); },
  },
  {
    name: 'CancelDirectDebit', module: 'payment-app', interfaceId: 'Payment.DirectDebitServices.ReqResp.REST',
    path: `${DD}/canceldirectdebit`, activities: ['CANCEL_DIRECT_DEBIT'], sb: 'CSI/DCBS',
    async handler({ r }) {
      const d = await dd(r); const reason = r.need('REASON_CODE', 'reasonCode');
      if (!(await one('SELECT code FROM unsubscribe_reasons WHERE code=?', [reason]))) throw new EsbError('INVALID', `Unknown REASON_CODE ${reason}`);
      await q("UPDATE direct_debits SET status='CANCELLED', cancel_reason=? WHERE dd_id=?", [reason, d.dd_id]);
      return { ...ddOut(d), status: 'CANCELLED', reasonCode: reason };
    },
  },
  {
    name: 'UpdateDirectDebit', module: 'payment-app', interfaceId: 'Payment.DirectDebitServices.ReqResp.REST',
    path: `${DD}/updatedirectdebit`, alsoOn: `${DD}/canceldirectdebit`, assumed: true, activities: ['UPDATE_DIRECT_DEBIT_DATE', 'UPDATE_DIRECT_DEBIT_AMOUNT'], sb: 'CSI/DCBS',
    async handler({ r }) {
      const d = await dd(r); const day = r.get('DEBIT_DAY', 'debitDate', 'debitDay'); const lim = r.get('AMOUNT_LIMIT', 'amountLimit');
      if (!day && !lim) throw new EsbError('MANDATORY', 'DEBIT_DAY or AMOUNT_LIMIT is required');
      if (day && !(Number(day) >= 1 && Number(day) <= 28)) throw new EsbError('INVALID', 'DEBIT_DAY must be 1-28');
      if (lim && !(Number(lim) > 0)) throw new EsbError('INVALID', 'AMOUNT_LIMIT must be positive');
      await q('UPDATE direct_debits SET debit_day=COALESCE(?,debit_day), amount_limit=COALESCE(?,amount_limit) WHERE dd_id=?', [day || null, lim || null, d.dd_id]);
      return ddOut(await one('SELECT * FROM direct_debits WHERE dd_id=?', [d.dd_id]));
    },
  },
  {
    name: 'RemoveDirectDebitCard', module: 'payment-app', interfaceId: 'Payment.DirectDebitServices.ReqResp.REST',
    path: `${DD}/removedirectdebitcard`, alsoOn: `${DD}/canceldirectdebit`, assumed: true, activities: ['REMOVE_DIRECT_DEBIT_CARD'], sb: 'CSI/DCBS',
    async handler({ r }) {
      const d = await dd(r);
      await q("UPDATE direct_debits SET card_masked=NULL, status='CARD_REMOVED' WHERE dd_id=?", [d.dd_id]);
      return { ...ddOut(d), card: null, status: 'CARD_REMOVED' };
    },
  },
  {
    name: 'GetUnsubscribeReasons', module: 'payment-app', interfaceId: 'Payment.DirectDebitServices.ReqResp.REST',
    path: `${DD}/getunsubscribereasons`, assumed: true, activities: ['GET_UNSUBSCRIBE_REASONS'], sb: 'CSI',
    async handler({ r }) {
      const lang = (r.get('LANGUAGE') || 'en').toLowerCase();
      const rows = await q('SELECT code, reason_en, reason_ar FROM unsubscribe_reasons ORDER BY code');
      return { reasons: rows.map((x) => ({ code: x.code, text: lang === 'ar' ? x.reason_ar : x.reason_en })) };
    },
  },
];
