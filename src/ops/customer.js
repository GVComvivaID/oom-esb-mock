const { q, one, tx } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

async function findCustomer(r) {
  const m = r.get('MSISDN', 'FDN', 'SUBSCRIBER_NUMBER', 'SERVICE_NUMBER');
  if (m) {
    const s = await one('SELECT customer_id FROM subscriptions WHERE msisdn=?', [msisdn(m)]);
    if (!s) throw new EsbError('NOT_FOUND', `No subscriber for ${m}`);
    return s.customer_id;
  }
  const cid = r.get('CUSTOMERID', 'CUSTOMER_ID');
  if (cid) return cid;
  const docNo = r.get('DOCUMENT_NUMBER', 'idNo', 'ID_NUMBER');
  if (docNo) {
    const c = await one('SELECT customer_id FROM customers WHERE id_number=?', [docNo]);
    if (!c) throw new EsbError('NOT_FOUND', `No customer with document ${docNo}`);
    return c.customer_id;
  }
  throw new EsbError('MANDATORY', 'One of MSISDN, FDN, DOCUMENT_NUMBER or CUSTOMERID is required');
}

module.exports = [
  {
    name: 'RetrieveCustomer', module: 'customermgmt-app', interfaceId: 'CustomerMgmt.RetrieveCustomer.ReqResp.REST',
    path: '/customermgmt-app/v1/customer/retrieve', activities: ['RETRIEVE_CUSTOMER', 'RETRIEVE_CUSTOMER_STATUS_INFO'], sb: 'CSI',
    async handler({ r, activity }) {
      const id = await findCustomer(r);
      const c = await one('SELECT * FROM customers WHERE customer_id=?', [id]);
      if (!c) throw new EsbError('NOT_FOUND', `Customer ${id} not found`);
      const status = { customerId: c.customer_id, customerType: c.customer_type, status: c.status,
        statusReason: c.status === 'SUSPENDED' ? 'NON_PAYMENT' : null };
      if (activity === 'RETRIEVE_CUSTOMER_STATUS_INFO') return { customer: status };
      const accounts = await q('SELECT account_number accountNumber, bill_format billFormat, bill_email billEmail, credit_limit creditLimit, status FROM billing_accounts WHERE customer_id=?', [id]);
      const subs = await q('SELECT msisdn serviceNumber, line_type lineType, payment_type paymentType, plan_id planId, status, activated_at activationDate, account_number accountNumber FROM subscriptions WHERE customer_id=?', [id]);
      return { customer: { ...status, partyType: c.customer_type === 'B' ? 'Organization' : 'Individual',
        firstName: c.first_name, lastName: c.last_name, nationality: c.nationality, birthDate: c.birth_date, email: c.email,
        creditClass: c.credit_class, identification: { idType: c.id_type, idNumber: c.id_number, expiryDate: c.id_expiry } },
        billingAccounts: accounts, subscriptions: subs };
    },
  },
  {
    name: 'CreateCustomer', module: 'customermgmt-app', interfaceId: 'CustomerMgmt.CreateCustomer.ReqResp.REST',
    path: '/customermgmt-app/v1/customer/create', assumed: true, activities: ['CREATE_CUSTOMER'], sb: 'CSI',
    async handler({ r }) {
      const first = r.need('firstName'), last = r.need('lastName'), idType = r.need('idType', 'DOCUMENT_NAME'), idNo = r.need('idNumber', 'idNo', 'DOCUMENT_NUMBER');
      const dup = await one('SELECT customer_id FROM customers WHERE id_type=? AND id_number=?', [idType, idNo]);
      if (dup) throw new EsbError('BUSINESS', `Customer already exists: ${dup.customer_id}`);
      return tx(async (run) => {
        const n = (await run('SELECT COUNT(*) c FROM customers'))[0].c + 1001;
        const cid = `CUST${n}`, acc = `ACC${n + 4000}`;
        await run('INSERT INTO customers (customer_id,customer_type,first_name,last_name,id_type,id_number,id_expiry,birth_date,nationality,email) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [cid, r.get('customerType') || 'C', first, last, idType, idNo, r.get('idExpiry') || null, r.get('birthDate') || null, r.get('nationality') || null, r.get('email') || null]);
        await run('INSERT INTO billing_accounts (account_number,customer_id,bill_email) VALUES (?,?,?)', [acc, cid, r.get('email') || null]);
        return { customerId: cid, accountNumber: acc, status: 'ACTIVE' };
      });
    },
  },
];
module.exports.findCustomer = findCustomer;
