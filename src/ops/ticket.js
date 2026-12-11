const { q, one } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

module.exports = [
  {
    name: 'TrackTicket', module: 'troubleticketmgmt-app', interfaceId: 'TroubleTicketMgmt.TrackTicket.ReqResp.REST',
    path: '/troubleticketmgmt-app/v1/ticket/track', assumed: true, activities: ['TRACK_TICKET'], sb: 'BMC Remedy',
    async handler({ r }) {
      const cols = 'ticket_id ticketId, msisdn, category, description, status, created_at createdAt, updated_at updatedAt';
      const id = r.get('TICKET_ID', 'ticketId');
      if (id) { const t = await one(`SELECT ${cols} FROM tickets WHERE ticket_id=?`, [id]); if (!t) throw new EsbError('NOT_FOUND', `Ticket ${id} not found`); return { tickets: [t] }; }
      const m = msisdn(r.need('MSISDN', 'TICKET_ID'));
      return { msisdn: m, tickets: await q(`SELECT ${cols} FROM tickets WHERE msisdn=? ORDER BY created_at DESC`, [m]) };
    },
  },
];
