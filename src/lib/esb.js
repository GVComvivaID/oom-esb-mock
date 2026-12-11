// ESB envelope helpers: request parsing, response and error format, error codes.
// Request (all operations): { "header": { transactionId, activityName, timeStamp, additionalInformation:[{name,value}] },
//                             "requestPayload": { ...fields or additionalInformation:[{name,value}] } }
// Success: HTTP 200 { header:{interfaceId,transactionId,timeStamp}, responsePayload:{...},
//                     additionalInformation:[{name:"RESPONSE_CODE",value:"0"},{name:"RESPONSE_MESSAGE",value:"Success"}] }
// Business error: HTTP 409 with errorCode 10001 | 10003 | 10012 | 10013 ; system error: HTTP 520 errorCode 99999

const CODES = {
  MANDATORY: ['10001', 'Mandatory parameter missing'],
  INVALID: ['10003', 'Invalid parameter value'],
  NOT_FOUND: ['10012', 'Record not found'],
  BUSINESS: ['10013', 'Business validation failed'],
};

class EsbError extends Error {
  constructor(kind, detail, http = 409) {
    super(detail || CODES[kind][1]);
    this.code = CODES[kind] ? CODES[kind][0] : kind;
    this.http = http;
  }
}

const norm = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');

function collectPairs(obj, out) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) { obj.forEach((x) => collectPairs(x, out)); return; }
  if ('name' in obj && 'value' in obj && Object.keys(obj).length <= 3) { out[norm(obj.name)] = obj.value; return; }
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && typeof v === 'object') collectPairs(v, out);
    else if (!(norm(k) in out)) out[norm(k)] = v;
  }
}

function parse(body) {
  const header = (body && body.header) || {};
  const payload = (body && body.requestPayload) || {};
  const flat = {};
  collectPairs(payload, flat);
  collectPairs(header.additionalInformation || [], flat);
  return {
    header, payload,
    get: (...names) => { for (const n of names) { const v = flat[norm(n)]; if (v !== undefined && v !== '') return v; } return undefined; },
    need: (...names) => {
      for (const n of names) { const v = flat[norm(n)]; if (v !== undefined && v !== '') return v; }
      throw new EsbError('MANDATORY', `Mandatory parameter missing: ${names.join(' or ')}`);
    },
  };
}

const ts = () => new Date().toISOString().replace('Z', '');

function envelope(op, txId) { return { interfaceId: op.interfaceId, transactionId: txId, timeStamp: ts() }; }

function ok(op, txId, responsePayload, extra = []) {
  return { header: envelope(op, txId), responsePayload,
    additionalInformation: [{ name: 'RESPONSE_CODE', value: '0' }, { name: 'RESPONSE_MESSAGE', value: 'Success' }, ...extra] };
}

function err(op, txId, code, message) {
  return { header: envelope(op || { interfaceId: 'ESB.Mock' }, txId), error: { errorCode: code, errorMessage: message },
    additionalInformation: [{ name: 'RESPONSE_CODE', value: code }, { name: 'RESPONSE_MESSAGE', value: message }] };
}

// MSISDN helpers: accept 9XXXXXXX, 9689XXXXXXX, +968..., 00968...
function msisdn(v) {
  if (v === undefined) return v;
  let s = String(v).replace(/[^0-9]/g, '');
  if (s.startsWith('00')) s = s.slice(2);
  if (s.length === 8) s = '968' + s;
  if (!/^968\d{8}$/.test(s)) throw new EsbError('INVALID', `Invalid MSISDN/FDN: ${v}`);
  return s;
}

module.exports = { EsbError, parse, ok, err, msisdn, ts };
