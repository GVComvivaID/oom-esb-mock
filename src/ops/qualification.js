const { q, one } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

module.exports = [
  {
    name: 'CheckServiceQualification', module: 'servicequalificationmgmt-app', interfaceId: 'ServiceQualificationMgmt.ManageServiceQualification.ReqResp.REST',
    path: '/servicequalificationmgmt-app/v1/servicequalification/check', activities: ['CHECK_SERVICE_QUALIFICATION'], sb: 'CSI',
    async handler({ r }) {
      const target = r.need('bundleId', 'productId', 'TARGET_PLAN');
      const p = await one('SELECT * FROM products WHERE product_id=?', [target]);
      if (!p) throw new EsbError('NOT_FOUND', `Product ${target} not found`);
      const m = r.get('MSISDN', 'FDN', 'SUBSCRIBER_NUMBER'); const cid = r.get('CUSTOMERID', 'CUSTOMER_ID');
      let c, s = null;
      if (m) { s = await one('SELECT * FROM subscriptions WHERE msisdn=?', [msisdn(m)]); if (!s) throw new EsbError('NOT_FOUND', `No subscriber for ${m}`); c = await one('SELECT * FROM customers WHERE customer_id=?', [s.customer_id]); }
      else if (cid) { c = await one('SELECT * FROM customers WHERE customer_id=?', [cid]); if (!c) throw new EsbError('NOT_FOUND', `Customer ${cid} not found`); }
      else throw new EsbError('MANDATORY', 'MSISDN, FDN or CUSTOMERID is required');
      const reasons = [];
      if (c.status !== 'ACTIVE') reasons.push({ code: 'CUSTOMER_NOT_ACTIVE', text: `Customer status is ${c.status}` });
      if (c.id_expiry && c.id_expiry < new Date().toISOString().slice(0, 10)) reasons.push({ code: 'ID_EXPIRED', text: 'Identity document expired' });
      if (s && s.line_type !== p.product_type) reasons.push({ code: 'LINE_TYPE_MISMATCH', text: `${p.product_type} product on a ${s.line_type} line` });
      if (s && p.category === 'BASE' && s.payment_type !== p.line_type && p.line_type === 'Postpaid') reasons.push({ code: 'MIGRATION_NEEDS_CREDIT_CHECK', text: 'Prepaid to postpaid needs ValidateCreditLimit' });
      const out = await one("SELECT COALESCE(SUM(b.outstanding),0) o FROM bills b JOIN billing_accounts a ON a.account_number=b.account_number WHERE a.customer_id=? AND b.due_date<CURDATE()", [c.customer_id]);
      if (out.o > 0) reasons.push({ code: 'OVERDUE_BALANCE', text: `Overdue amount OMR ${out.o}` });
      return { customerId: c.customer_id, msisdn: s ? s.msisdn : null, targetProduct: target, qualified: reasons.length === 0 ? 'Y' : 'N', reasons };
    },
  },
  {
    name: 'ValidateCreditLimit', module: 'accountmgmt-app', interfaceId: 'AccountMgmt.ValidateAccountDetails.ReqResp.REST',
    path: '/accountmgmt-app/v1/account/creditlimit/validate', activities: ['VALIDATE_CREDIT_LIMIT_ACTIVATION', 'VALIDATE_CREDIT_LIMIT_MIGRATION'], sb: 'BRE/CSI',
    async handler({ r }) {
      const idNo = r.need('idNo', 'ID_NUMBER', 'DOCUMENT_NUMBER'); const bundle = r.need('bundleId', 'productId');
      const p = await one('SELECT price, line_type FROM products WHERE product_id=?', [bundle]);
      if (!p) throw new EsbError('NOT_FOUND', `Bundle ${bundle} not found`);
      const c = await one('SELECT customer_id, credit_class FROM customers WHERE id_number=?', [idNo]);
      const cls = c ? c.credit_class : 'LOW';
      const rule = await one('SELECT * FROM credit_rules WHERE credit_class=?', [cls]);
      const used = c ? (await one(`SELECT COALESCE(SUM(pr.price),0) u FROM subscriptions s JOIN products pr ON pr.product_id=s.plan_id
        WHERE s.customer_id=? AND s.payment_type='Postpaid' AND s.status='ACTIVE'`, [c.customer_id])).u : 0;
      const needed = +(used + p.price).toFixed(3); const eligible = needed <= rule.max_limit;
      return { customerId: c ? c.customer_id : null, creditClass: cls, creditLimit: rule.max_limit, existingCommitment: used, requested: p.price,
        eligible: eligible ? 'Y' : 'N', documentsRequired: eligible ? [] : (rule.docs_required || 'Salary certificate').split(/,\s*/) };
    },
  },
  {
    name: 'RetrieveAvailableTechnology', module: 'servicequalificationmgmt-app', interfaceId: 'ServiceQualificationMgmt.RetrieveAvailableTechnology.ReqResp.REST',
    path: '/servicequalificationmgmt-app/v1/available/technology/retrieve', activities: ['RETRIEVE_AVAILABLE_TECH'], sb: 'Makani',
    async handler({ r }) {
      const lat = Number(r.need('LATITUDE', 'lat')); const lng = Number(r.need('LONGITUDE', 'long', 'lng'));
      if (Number.isNaN(lat) || Number.isNaN(lng)) throw new EsbError('INVALID', 'LATITUDE and LONGITUDE must be numbers');
      const rows = await q('SELECT area_name area, technology, max_speed_mbps maxSpeedMbps FROM technology_coverage WHERE ? BETWEEN lat_min AND lat_max AND ? BETWEEN lng_min AND lng_max ORDER BY max_speed_mbps DESC', [lat, lng]);
      return { latitude: lat, longitude: lng, available: rows.length > 0 ? 'Y' : 'N', technologies: rows };
    },
  },
];
