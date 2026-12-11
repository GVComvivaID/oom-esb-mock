const { q, one, tx } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

module.exports = [
  {
    name: 'GetSubscriberBalance', module: 'accountmgmt-app', interfaceId: 'AccountMgmt.RetrieveAccountDetails.ReqResp.REST',
    path: '/accountmgmt-app/v1/subscriber/balance/retrieve', activities: ['GET_SUBSCRIBER_BALANCE', 'GET_PAYG_BLOCK_STATUS'], sb: 'OCS AIR',
    async handler({ r, activity }) {
      const m = msisdn(r.need('SUBSCRIBER_NUMBER', 'MSISDN'));
      const s = await one('SELECT payment_type, status FROM subscriptions WHERE msisdn=?', [m]);
      if (!s) throw new EsbError('NOT_FOUND', `No subscriber for ${m}`);
      const pt = r.get('PAYMENT_TYPE'); if (pt && pt.toUpperCase() !== s.payment_type.toUpperCase()) throw new EsbError('BUSINESS', `Line is ${s.payment_type}, not ${pt}`);
      const b = await one('SELECT * FROM balances WHERE msisdn=?', [m]);
      if (activity === 'GET_PAYG_BLOCK_STATUS') return { subscriberNumber: m, paygBlocked: b && b.payg_blocked ? 'TRUE' : 'FALSE' };
      const out = { subscriberNumber: m, paymentType: s.payment_type, lineStatus: s.status };
      if (String(r.get('REQUEST_MAIN_ACCOUNT_BALANCE_FLAG') || 'TRUE').toUpperCase() === 'TRUE')
        out.mainAccount = { balance: b ? b.main_balance : 0, currency: 'OMR', expiryDate: b ? b.expiry_date : null };
      out.dedicatedAccounts = await q('SELECT bucket_type type, total, used, (total-used) remaining, unit, expiry_date expiryDate FROM balance_buckets WHERE msisdn=?', [m]);
      return out;
    },
  },
  {
    name: 'Refill', module: 'accountmgmt-app', interfaceId: 'AccountMgmt.Refill.ReqResp.REST',
    path: '/accountmgmt-app/v1/subscriber/refill', assumed: true, activities: ['VOUCHER_REFILL'], sb: 'OCS',
    async handler({ r }) {
      const m = msisdn(r.need('SUBSCRIBER_NUMBER', 'MSISDN')); const pin = String(r.need('VOUCHER_PIN', 'voucherNumber', 'PIN'));
      return tx(async (run) => {
        const s = (await run('SELECT payment_type, status FROM subscriptions WHERE msisdn=?', [m]))[0];
        if (!s) throw new EsbError('NOT_FOUND', `No subscriber for ${m}`);
        if (s.payment_type !== 'Prepaid') throw new EsbError('BUSINESS', 'Voucher refill is for prepaid lines only');
        const v = (await run('SELECT * FROM vouchers WHERE pin=? FOR UPDATE', [pin]))[0];
        if (!v) throw new EsbError('NOT_FOUND', 'Voucher not found');
        if (v.status !== 'NEW') throw new EsbError('BUSINESS', `Voucher is ${v.status}`);
        await run("UPDATE vouchers SET status='USED', used_by=?, used_at=NOW() WHERE pin=?", [m, pin]);
        await run('UPDATE balances SET main_balance=main_balance+?, expiry_date=GREATEST(COALESCE(expiry_date,CURDATE()),DATE_ADD(CURDATE(),INTERVAL 30 DAY)), payg_blocked=0 WHERE msisdn=?', [v.amount, m]);
        await run("INSERT INTO recharges (msisdn,amount,method,voucher_pin,recharged_at) VALUES (?,?,'VOUCHER',?,NOW())", [m, v.amount, pin]);
        const b = (await run('SELECT main_balance, expiry_date FROM balances WHERE msisdn=?', [m]))[0];
        return { subscriberNumber: m, refillAmount: v.amount, newBalance: b.main_balance, expiryDate: b.expiry_date, currency: 'OMR' };
      });
    },
  },
];
