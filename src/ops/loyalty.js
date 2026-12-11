const { q, one, tx } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

const TIERS = ['BLUE', 'SILVER', 'GOLD', 'PLATINUM'];
const L = '/loyaltymgmt-app/v1/loyalty';
async function member(r, must = true) {
  const m = msisdn(r.need('MSISDN', 'SUBSCRIBER_NUMBER'));
  const mem = await one('SELECT * FROM loyalty_members WHERE msisdn=?', [m]);
  if (!mem && must) throw new EsbError('NOT_FOUND', `${m} is not enrolled in Nojoom`);
  return { m, mem };
}

module.exports = [
  {
    name: 'SubscribeToLoyaltyPoints', module: 'loyaltymgmt-app', interfaceId: 'LoyaltyMgmt.SubscribeToLoyalty.ReqResp.REST',
    path: `${L}/subscribe`, assumed: true, activities: ['SUBSCRIBE_LOYALTY'], sb: 'Nojoom LMS',
    async handler({ r }) {
      const { m, mem } = await member(r, false);
      if (mem) throw new EsbError('BUSINESS', `${m} is already enrolled (${mem.tier})`);
      const s = await one('SELECT status FROM subscriptions WHERE msisdn=?', [m]);
      if (!s) throw new EsbError('NOT_FOUND', `No subscriber for ${m}`);
      if (s.status !== 'ACTIVE') throw new EsbError('BUSINESS', 'Line must be active to enrol');
      await q("INSERT INTO loyalty_members (msisdn,program,tier,points,enrolled_at) VALUES (?,'NOJOOM','BLUE',100,NOW())", [m]);
      await q("INSERT INTO loyalty_transactions (msisdn,txn_type,points,description,created_at) VALUES (?,'EARN',100,'Welcome bonus',NOW())", [m]);
      return { msisdn: m, program: 'NOJOOM', tier: 'BLUE', points: 100, status: 'ENROLLED' };
    },
  },
  {
    name: 'retrieveBasicLoyaltySubscDetails', module: 'loyaltymgmt-app', interfaceId: 'LoyaltyMgmt.RetrieveLoyaltyDetails.ReqResp.REST',
    path: `${L}/subscription/details/retrieve`, assumed: true, activities: ['RETRIEVE_LOYALTY_DETAILS'], sb: 'Nojoom LMS',
    async handler({ r }) {
      const { m, mem } = await member(r);
      const next = TIERS[TIERS.indexOf(mem.tier) + 1] || null;
      return { msisdn: m, program: mem.program, tier: mem.tier, points: mem.points, status: mem.status, enrolledAt: mem.enrolled_at, nextTier: next };
    },
  },
  {
    name: 'retrieveRedemptionOptions', module: 'loyaltymgmt-app', interfaceId: 'LoyaltyMgmt.RetrieveRedemptionOptions.ReqResp.REST',
    path: `${L}/redemption/options/retrieve`, assumed: true, activities: ['RETRIEVE_REDEMPTION_OPTIONS'], sb: 'Nojoom LMS',
    async handler({ r }) {
      const { m, mem } = await member(r);
      const rows = await q("SELECT offer_id offerId, name, points_required pointsRequired, reward_type rewardType, reward_value rewardValue, min_tier minTier FROM loyalty_offers WHERE status='ACTIVE' ORDER BY points_required");
      return { msisdn: m, points: mem.points, options: rows.map((o) => ({ ...o,
        eligible: TIERS.indexOf(mem.tier) >= TIERS.indexOf(o.minTier) && mem.points >= o.pointsRequired ? 'Y' : 'N' })) };
    },
  },
  {
    name: 'RedeemPoints', module: 'loyaltymgmt-app', interfaceId: 'LoyaltyMgmt.RedeemPoints.ReqResp.REST',
    path: `${L}/points/redeem`, assumed: true, activities: ['REDEEM_POINTS'], sb: 'Nojoom LMS/OCS',
    async handler({ r }) {
      const { m } = await member(r); const offerId = r.need('OFFER_ID', 'offerId');
      return tx(async (run) => {
        const mem = (await run('SELECT * FROM loyalty_members WHERE msisdn=? FOR UPDATE', [m]))[0];
        const o = (await run("SELECT * FROM loyalty_offers WHERE offer_id=? AND status='ACTIVE'", [offerId]))[0];
        if (!o) throw new EsbError('NOT_FOUND', `Offer ${offerId} not found`);
        if (TIERS.indexOf(mem.tier) < TIERS.indexOf(o.min_tier)) throw new EsbError('BUSINESS', `Offer needs tier ${o.min_tier}`);
        if (mem.points < o.points_required) throw new EsbError('BUSINESS', `Not enough points: ${mem.points} < ${o.points_required}`);
        await run('UPDATE loyalty_members SET points=points-? WHERE msisdn=?', [o.points_required, m]);
        await run("INSERT INTO loyalty_transactions (msisdn,txn_type,points,description,created_at) VALUES (?,'REDEEM',?,?,NOW())", [m, -o.points_required, o.name]);
        if (o.reward_type === 'DATA') await run("INSERT INTO balance_buckets (msisdn,bucket_type,total,used,unit,expiry_date) VALUES (?,'DATA',?,0,'MB',DATE_ADD(CURDATE(),INTERVAL 7 DAY))", [m, parseInt(o.reward_value, 10)]);
        if (o.reward_type === 'VOICE') await run("INSERT INTO balance_buckets (msisdn,bucket_type,total,used,unit,expiry_date) VALUES (?,'VOICE',?,0,'MIN',DATE_ADD(CURDATE(),INTERVAL 7 DAY))", [m, parseInt(o.reward_value, 10)]);
        if (o.reward_type === 'CREDIT') await run('UPDATE balances SET main_balance=main_balance+? WHERE msisdn=?', [Number(o.reward_value), m]);
        return { msisdn: m, offerId, reward: { type: o.reward_type, value: o.reward_value }, pointsRedeemed: o.points_required, pointsBalance: mem.points - o.points_required, redemptionId: `RD-${Date.now()}` };
      });
    },
  },
  {
    name: 'RetrievePointsHistory', module: 'loyaltymgmt-app', interfaceId: 'LoyaltyMgmt.RetrievePointsHistory.ReqResp.REST',
    path: `${L}/points/history/retrieve`, assumed: true, activities: ['RETRIEVE_POINTS_HISTORY'], sb: 'Nojoom LMS',
    async handler({ r }) {
      const { m, mem } = await member(r); const st = (r.get('STATUS') || 'ALL').toUpperCase();
      const rows = await q(`SELECT txn_type type, points, description, created_at date FROM loyalty_transactions WHERE msisdn=?
        ${st === 'ACTIVE' ? "AND txn_type='EARN' AND created_at>=DATE_SUB(NOW(),INTERVAL 1 YEAR)" : st === 'ARCHIVED' ? "AND (txn_type<>'EARN' OR created_at<DATE_SUB(NOW(),INTERVAL 1 YEAR))" : ''} ORDER BY created_at DESC`, [m]);
      return { msisdn: m, points: mem.points, history: rows };
    },
  },
];
