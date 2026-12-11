const { q, one, tx } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

module.exports = [
  {
    name: 'RetrieveNumberInformation', module: 'resourcemgmt-app', interfaceId: 'ResourceMgmt.RetrieveNumberInformation.ReqResp.REST',
    path: '/resourcemgmt-app/v1/resource/numberinformation/retrieve', activities: ['RETRIEVE_NUMBER_INFORMATION'], sb: 'RBM',
    async handler({ r }) {
      const cat = r.get('CATEGORY', 'NUMBER_CATEGORY'); const pat = r.get('PATTERN', 'SEARCH_PATTERN');
      const limit = Math.min(Number(r.get('LIMIT', 'COUNT') || 10), 50);
      const rows = await q(`SELECT msisdn, category, price FROM number_pool WHERE status='AVAILABLE'
        ${cat ? 'AND category=?' : ''} ${pat ? 'AND msisdn LIKE ?' : ''} ORDER BY msisdn LIMIT ?`,
        [...(cat ? [cat] : []), ...(pat ? [`%${pat}%`] : []), limit]);
      return { numbers: rows.map((x) => ({ msisdn: x.msisdn, category: x.category, price: x.price, currency: 'OMR' })), count: rows.length };
    },
  },
  {
    name: 'ReserveUnreserveNumber', module: 'resourcemgmt-app', interfaceId: 'ResourceMgmt.ReserveUnreserveNumber.ReqResp.REST',
    path: '/resourcemgmt-app/v1/reserveresources/reserveunreservenumber', activities: ['RESERVE_RESOURCE', 'UNRESERVE_RESOURCE', 'RESERVE_RESOURCE_PERMANENT'], sb: 'RBM',
    async handler({ r, activity }) {
      const m = msisdn(r.need('MSISDN', 'RESOURCE_VALUE'));
      const n = await one('SELECT * FROM number_pool WHERE msisdn=?', [m]);
      if (!n) throw new EsbError('NOT_FOUND', `Number ${m} not in pool`);
      const by = r.get('RESERVED_BY', 'ORDER_ID', 'USER_ID') || 'mock';
      if (activity === 'UNRESERVE_RESOURCE') {
        if (n.status !== 'RESERVED') throw new EsbError('BUSINESS', `Number ${m} is ${n.status}, not RESERVED`);
        await q("UPDATE number_pool SET status='AVAILABLE', reserved_by=NULL, reserved_until=NULL WHERE msisdn=?", [m]);
        return { msisdn: m, status: 'AVAILABLE' };
      }
      if (n.status !== 'AVAILABLE' && !(n.status === 'RESERVED' && n.reserved_by === by)) throw new EsbError('BUSINESS', `Number ${m} is ${n.status}`);
      const hours = activity === 'RESERVE_RESOURCE_PERMANENT' ? 24 * 30 : 1;
      await q('UPDATE number_pool SET status=\'RESERVED\', reserved_by=?, reserved_until=DATE_ADD(NOW(), INTERVAL ? HOUR) WHERE msisdn=?', [by, hours, m]);
      const row = await one('SELECT reserved_until FROM number_pool WHERE msisdn=?', [m]);
      return { msisdn: m, status: 'RESERVED', reservedBy: by, reservedUntil: row.reserved_until };
    },
  },
  {
    name: 'ValidateResource', module: 'resourcemgmt-app', interfaceId: 'ResourceMgmt.ValidateResources.ReqResp.REST',
    path: '/resourcemgmt-app/v1/resources/validate', activities: ['VALIDATE_SIM_MSISDN_PAIR', 'VALIDATE_USSD_MOBILE_NUMBER', 'VALIDATE_SIM'], sb: 'RBM',
    async handler({ r, activity }) {
      if (activity === 'VALIDATE_SIM') {
        const iccid = r.need('SIM', 'ICCID');
        const s = await one('SELECT iccid, sim_type, status FROM sims WHERE iccid=?', [iccid]);
        if (!s) throw new EsbError('NOT_FOUND', `SIM ${iccid} not found`);
        return { iccid, simType: s.sim_type, valid: s.status === 'AVAILABLE', status: s.status };
      }
      const m = msisdn(r.need('MSISDN'));
      if (activity === 'VALIDATE_SIM_MSISDN_PAIR') {
        const iccid = r.need('SIM', 'ICCID');
        const s = await one('SELECT iccid FROM subscriptions WHERE msisdn=?', [m]);
        return { msisdn: m, iccid, valid: !!s && s.iccid === iccid };
      }
      // VALIDATE_USSD_MOBILE_NUMBER: used for port-in, the number must NOT be an Ooredoo number
      const p = await one('SELECT operator FROM operator_prefixes WHERE ? LIKE CONCAT(prefix,\'%\') ORDER BY LENGTH(prefix) DESC LIMIT 1', [m]);
      const operator = p ? p.operator : 'UNKNOWN';
      const active = await one('SELECT status FROM subscriptions WHERE msisdn=?', [m]);
      return { msisdn: m, operator, isOoredooNumber: operator === 'OOREDOO' || !!active, eligibleForPortIn: operator === 'OTHER' && !active };
    },
  },
  {
    name: 'RetrieveResourceAttributes', module: 'resourcemgmt-app', interfaceId: 'ResourceMgmt.RetrieveResourceAttributes.ReqResp.REST',
    path: '/resourcemgmt-app/v1/resource/retrieve/attributes', activities: ['RETRIEVE_MOBILE_RESOURCE_ATTRIBUTES', 'RETRIEVE_FIXED_RESOURCE_ATTRIBUTES', 'RETRIEVE_ICCID'], sb: 'RBM',
    async handler({ r, activity }) {
      if (activity === 'RETRIEVE_FIXED_RESOURCE_ATTRIBUTES') {
        const f = msisdn(r.need('FDN'));
        const s = await one('SELECT msisdn, plan_id, status FROM subscriptions WHERE msisdn=? AND line_type=\'Fixed\'', [f]);
        if (!s) throw new EsbError('NOT_FOUND', `Fixed line ${f} not found`);
        return { fdn: f, technology: 'FTTH', planId: s.plan_id, status: s.status, ontSerial: `MOCK-ONT-${f.slice(-4)}` };
      }
      const m = msisdn(r.get('MSISDN')); const iccidIn = r.get('ICCID', 'SIM');
      let s;
      if (m) s = await one('SELECT s.* FROM sims s JOIN subscriptions u ON u.iccid=s.iccid WHERE u.msisdn=?', [m]);
      else if (iccidIn) s = await one('SELECT * FROM sims WHERE iccid=?', [iccidIn]);
      else if (activity === 'RETRIEVE_ICCID') s = await one("SELECT * FROM sims WHERE status='AVAILABLE' AND sim_type=? ORDER BY iccid LIMIT 1", [r.get('SIM_TYPE') || 'ESIM']);
      else throw new EsbError('MANDATORY', 'MSISDN or ICCID is required');
      if (!s) throw new EsbError('NOT_FOUND', 'SIM not found');
      const out = { msisdn: m || null, iccid: s.iccid, imsi: s.imsi, simType: s.sim_type, status: s.status };
      if (s.sim_type === 'ESIM') Object.assign(out, { eid: s.eid, smdpAddress: s.smdp_address, activationCode: s.activation_code });
      return out;
    },
  },
  {
    name: 'RetrieveSimAndPUKInformation', module: 'resourcemgmt-app', interfaceId: 'ResourceMgmt.RetrieveResources.ReqResp.REST',
    path: '/resourcemgmt-app/v1/resource/retrieve/simandpukinfo', activities: ['RETRIEVE_SIM_PUK'], sb: 'RBM',
    async handler({ r }) {
      const m = r.get('MSISDN', 'FDN'); const sim = r.get('SIM', 'ICCID');
      let s;
      if (m) s = await one('SELECT s.* FROM sims s JOIN subscriptions u ON u.iccid=s.iccid WHERE u.msisdn=?', [msisdn(m)]);
      else if (sim) s = await one('SELECT * FROM sims WHERE iccid=?', [sim]);
      else throw new EsbError('MANDATORY', 'MSISDN or SIM is required');
      if (!s) throw new EsbError('NOT_FOUND', 'SIM not found');
      return { msisdn: m ? msisdn(m) : null, iccid: s.iccid, imsi: s.imsi, puk1: s.puk1, puk2: s.puk2, simType: s.sim_type };
    },
  },
];
