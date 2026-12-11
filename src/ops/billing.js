const { q, one } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

async function account(r) {
  const acc = r.get('ACCOUNT_NUMBER', 'accountNumber', 'BILLING_ACCOUNT');
  if (acc) { const a = await one('SELECT * FROM billing_accounts WHERE account_number=?', [acc]); if (!a) throw new EsbError('NOT_FOUND', `Account ${acc} not found`); return a; }
  const m = r.get('SUBSCRIBER_NUMBER', 'MSISDN', 'FDN');
  if (!m) throw new EsbError('MANDATORY', 'ACCOUNT_NUMBER or SUBSCRIBER_NUMBER is required');
  const a = await one('SELECT a.* FROM billing_accounts a JOIN subscriptions s ON s.account_number=a.account_number WHERE s.msisdn=?', [msisdn(m)]);
  if (!a) throw new EsbError('NOT_FOUND', `No account for ${m}`);
  return a;
}
const billCols = 'bill_id billId, bill_type billType, bill_date billDate, due_date dueDate, amount, outstanding, status';

module.exports = [
  {
    name: 'GetBillingInquiry', module: 'customerbillmgmt-app', interfaceId: 'CustomerBillMgmt.ManageCustomerBills.ReqResp.REST',
    path: '/customerbillmgmt-app/v1/billing/inquiry/get', activities: ['GET_BILLING_INQUIRY', 'GET_LEGAL_FEE'], sb: 'CSI/DCBS/EC22',
    async handler({ r, activity }) {
      const a = await account(r);
      const unpaid = await q(`SELECT ${billCols} FROM bills WHERE account_number=? AND outstanding>0 ORDER BY bill_date`, [a.account_number]);
      const total = +unpaid.reduce((s, b) => s + b.outstanding, 0).toFixed(3);
      const overdue = +unpaid.filter((b) => b.dueDate < new Date().toISOString().slice(0, 10)).reduce((s, b) => s + b.outstanding, 0).toFixed(3);
      if (activity === 'GET_LEGAL_FEE') return { accountNumber: a.account_number, overdueAmount: overdue, legalFee: +(overdue * 0.05).toFixed(3), currency: 'OMR' };
      const last = await one('SELECT amount, paid_at paidAt, method FROM payments WHERE account_number=? ORDER BY paid_at DESC LIMIT 1', [a.account_number]);
      return { accountNumber: a.account_number, accountStatus: a.status, accountBalance: { outstanding: total, overdue, currency: 'OMR' },
        unpaidBills: unpaid, lastPayment: last, creditLimit: a.credit_limit };
    },
  },
  {
    name: 'RetrieveCustomerBill', module: 'customerbillmgmt-app', interfaceId: 'CustomerBillMgmt.ManageCustomerBill.ReqResp.REST',
    path: '/customerbillmgmt-app/v1/customer/bill/retrieve',
    activities: ['GET_BILL_HISTORY', 'REQUEST_INTERIM_BILL', 'GET_INTERIM_BILL_DETAILS', 'DOWNLOAD_INTERIM_BILL', 'DOWNLOAD_BILL'], sb: 'DCBS',
    async handler({ r, activity }) {
      if (activity === 'GET_INTERIM_BILL_DETAILS' || activity.startsWith('DOWNLOAD')) {
        const id = r.need('BILL_ID', 'BILL_RUN_ID', 'billId');
        const b = await one(`SELECT ${billCols}, account_number accountNumber FROM bills WHERE bill_id=?`, [id]);
        if (!b) throw new EsbError('NOT_FOUND', `Bill ${id} not found`);
        if (activity === 'GET_INTERIM_BILL_DETAILS') return { bill: b };
        const pdf = Buffer.from(`%PDF-1.4\n% Mock bill ${b.billId} for ${b.accountNumber}: OMR ${b.amount}\n%%EOF`).toString('base64');
        return { billId: b.billId, fileName: `${b.billId}.pdf`, mimeType: 'application/pdf', content: pdf };
      }
      const a = await account(r);
      if (activity === 'REQUEST_INTERIM_BILL') {
        const id = `INT-${a.account_number}-${Date.now().toString().slice(-6)}`;
        const amt = (await one("SELECT COALESCE(SUM(charge),0) c FROM usage_records u JOIN subscriptions s ON s.msisdn=u.msisdn WHERE s.account_number=? AND u.started_at>=DATE_SUB(NOW(),INTERVAL 30 DAY)", [a.account_number])).c;
        await q("INSERT INTO bills VALUES (?,?,CURDATE(),DATE_ADD(CURDATE(),INTERVAL 15 DAY),?,?, 'UNPAID','INTERIM')", [id, a.account_number, amt, amt]);
        return { billRunId: id, accountNumber: a.account_number, status: 'GENERATED', amount: amt };
      }
      const rows = await q(`SELECT ${billCols} FROM bills WHERE account_number=? ORDER BY bill_date DESC LIMIT ?`, [a.account_number, Number(r.get('LIMIT') || 12)]);
      return { accountNumber: a.account_number, bills: rows };
    },
  },
  {
    name: 'MangeBillingAccount', module: 'accountmgmt-app', interfaceId: 'AccountMgmt.ManageBillingAccount.ReqResp.REST',
    path: '/accountmgmt-app/v1/billingaccount/manage', assumed: true, activities: ['UPDATE_BILLING_ACCOUNT'], sb: 'DCBS',
    async handler({ r }) {
      const a = await account(r);
      const fmt = r.get('BILL_FORMAT', 'billFormat'); const email = r.get('BILL_EMAIL', 'billEmail', 'EMAIL'); const lang = r.get('BILL_LANGUAGE', 'billLanguage');
      if (!fmt && !email && !lang) throw new EsbError('MANDATORY', 'At least one of BILL_FORMAT, BILL_EMAIL, BILL_LANGUAGE is required');
      if (fmt && !['E_BILL', 'PAPER', 'SMS'].includes(fmt)) throw new EsbError('INVALID', 'BILL_FORMAT must be E_BILL, PAPER or SMS');
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new EsbError('INVALID', 'Invalid BILL_EMAIL');
      if ((fmt || a.bill_format) === 'E_BILL' && !(email || a.bill_email)) throw new EsbError('BUSINESS', 'E_BILL needs a billing email');
      await q('UPDATE billing_accounts SET bill_format=COALESCE(?,bill_format), bill_email=COALESCE(?,bill_email), bill_language=COALESCE(?,bill_language) WHERE account_number=?', [fmt || null, email || null, lang || null, a.account_number]);
      const n = await one('SELECT account_number accountNumber, bill_format billFormat, bill_email billEmail, bill_language billLanguage FROM billing_accounts WHERE account_number=?', [a.account_number]);
      return { ...n, status: 'UPDATED' };
    },
  },
];
module.exports.account = account;
