const { q, one } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

const prodCols = `product_id productId, name_en nameEn, name_ar nameAr, product_type productType, line_type lineType,
  category, catalog_code catalogShortCode, price, validity_days validityDays, data_mb dataMB, voice_min voiceMinutes, sms`;

async function sub(m) {
  const s = await one('SELECT * FROM subscriptions WHERE msisdn=?', [msisdn(m)]);
  if (!s) throw new EsbError('NOT_FOUND', `No subscriber for ${m}`);
  return s;
}

module.exports = [
  {
    name: 'RetrieveProductOfferings', module: 'productmgmt-app', interfaceId: 'ProductMgmt.RetrieveProductOfferings.ReqResp.REST',
    path: '/productmgmt-app/v1/product/retrieve/offerings',
    activities: ['RETRIEVE_PRODUCT_OFFERINGS_BASE_ADDON_PLANS', 'RETRIEVE_PRODUCT_OFFERINGS_BASE_PLANS', 'RETRIEVE_PRODUCT_OFFERINGS_ADDON_PLANS'], sb: 'ESB DB',
    async handler({ r, activity }) {
      const cats = activity.endsWith('BASE_PLANS') ? ['BASE', 'BYOP'] : activity.endsWith('_ADDON_PLANS') && !activity.includes('BASE_ADDON') ? ['ADDON'] : ['BASE', 'ADDON', 'BYOP'];
      const code = r.get('catalogShortCode'); const pt = r.get('productType'); const lt = r.get('lineType');
      const rows = await q(`SELECT ${prodCols} FROM products WHERE status='ACTIVE' AND category IN (?)
        ${code ? 'AND catalog_code=?' : ''} ${pt ? 'AND product_type=?' : ''} ${lt ? 'AND line_type=?' : ''} ORDER BY category, price`,
        [cats, ...(code ? [code] : []), ...(pt ? [pt] : []), ...(lt ? [lt] : [])]);
      const lang = (r.get('LANGUAGE') || 'en').toLowerCase();
      return { language: lang, offerings: rows.map((p) => ({ ...p, name: lang === 'ar' ? p.nameAr : p.nameEn, currency: 'OMR' })) };
    },
  },
  {
    name: 'RetrieveSpecialOffers', module: 'productmgmt-app', interfaceId: 'ProductMgmt.RetrieveSpecialOffers.ReqResp.REST',
    path: '/productmgmt-app/v1/product/retrieve/specialoffers', assumed: true, activities: ['RETRIEVE_SPECIAL_OFFERS'], sb: 'ESB DB',
    async handler({ r }) {
      const s = await sub(r.need('MSISDN', 'SUBSCRIBER_NUMBER'));
      const rows = await q(`SELECT ${prodCols} FROM products p WHERE is_special=1 AND status='ACTIVE' AND line_type=? AND product_type=?
        AND product_id NOT IN (SELECT product_id FROM customer_products WHERE msisdn=? AND status='ACTIVE')`, [s.payment_type, s.line_type, s.msisdn]);
      return { msisdn: s.msisdn, offers: rows.map((p) => ({ ...p, discountPercent: 20, offerPrice: +(p.price * 0.8).toFixed(3), currency: 'OMR' })) };
    },
  },
  {
    name: 'RetrieveCustomerSubscriptions', module: 'subscriptionmgmt-app', interfaceId: 'SubscriptionMgmt.RetrieveCustomerSubscriptions.ReqResp.REST',
    path: '/subscriptionmgmt-app/v1/subscriptions/retrieve', activities: ['RETRIEVE_CUSTOMER_SUBSCRIPTIONS'], sb: 'OAB/OCS',
    async handler({ r }) {
      const s = await sub(r.need('MSISDN', 'SUBSCRIBER_NUMBER', 'SERVICE_NUMBER'));
      const products = await q(`SELECT cp.product_id productId, p.name_en name, p.category, cp.start_date startDate, cp.end_date endDate,
        cp.auto_renew autoRenew, cp.status FROM customer_products cp JOIN products p ON p.product_id=cp.product_id WHERE cp.msisdn=? AND cp.status='ACTIVE'`, [s.msisdn]);
      const buckets = await q('SELECT bucket_type type, total, used, (total-used) remaining, unit, expiry_date expiryDate FROM balance_buckets WHERE msisdn=?', [s.msisdn]);
      const bal = await one('SELECT main_balance mainBalance, currency, expiry_date expiryDate FROM balances WHERE msisdn=?', [s.msisdn]);
      return { msisdn: s.msisdn, lineType: s.line_type, paymentType: s.payment_type, status: s.status, basePlan: s.plan_id,
        subscriptions: products, balances: { main: bal, buckets } };
    },
  },
  {
    name: 'RetrieveAgreementSpecification', module: 'agreementmgmt-app', interfaceId: 'AgreementMgmt.RetrieveAgreementSpecification.ReqResp.REST',
    path: '/agreementmgmt-app/v1/agreement/specification/retrieve', assumed: true, activities: ['RETRIEVE_COMMITMENTS'], sb: 'CSI',
    async handler({ r }) {
      const s = await sub(r.need('MSISDN', 'SUBSCRIBER_NUMBER'));
      const rows = await q(`SELECT spec_name specificationName, commitment_months commitmentMonths, start_date startDate, end_date endDate,
        GREATEST(TIMESTAMPDIFF(MONTH, CURDATE(), end_date),0) remainingMonths, early_exit_fee earlyExitFee FROM agreements WHERE msisdn=?`, [s.msisdn]);
      return { msisdn: s.msisdn, commitments: rows };
    },
  },
];
module.exports.sub = sub;
