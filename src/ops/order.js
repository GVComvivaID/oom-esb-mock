const { one, tx } = require('../lib/db');
const { EsbError, msisdn } = require('../lib/esb');

function items(r) {
  const raw = r.payload.cartItems || r.payload.cartItem || r.payload.orderItems || (r.payload.cart && r.payload.cart.cartItems);
  if (!Array.isArray(raw) || !raw.length) throw new EsbError('MANDATORY', 'cartItems[] is required');
  return raw.map((i, n) => ({ id: i.id || n + 1, productId: i.productId || i.bundleId || i.product?.id, action: (i.action || 'add').toLowerCase() }));
}

module.exports = [
  {
    name: 'SubmitCart', module: 'ordermgmt-app', interfaceId: 'OrderMgmt.ManageCart.ReqResp.REST',
    path: '/ordermgmt-app/v1/cart/submit',
    activities: ['SUBMIT_CART_ACTV_PREPAID', 'SUBMIT_CART_ACTV_POSTPAID', 'SUBMIT_CART_CHANGE_PLAN', 'SUBMIT_CART_ADD_ADDON', 'SUBMIT_CART_CHANGE_SIM'], sb: 'CSI/BRE/RBM/DCBS',
    async handler({ r, activity }) {
      const its = items(r);
      return tx(async (run) => {
        const orderNo = `ORD${Date.now().toString().slice(-9)}`;
        let cid = r.get('customerId', 'CUSTOMERID'); let m = r.get('MSISDN', 'serviceNumber');
        const prods = [];
        for (const i of its) {
          const p = (await run("SELECT * FROM products WHERE product_id=? AND status='ACTIVE'", [i.productId]))[0];
          if (!p) throw new EsbError('NOT_FOUND', `Product ${i.productId} not found`);
          prods.push(p);
        }
        if (activity.startsWith('SUBMIT_CART_ACTV')) {
          if (!cid) throw new EsbError('MANDATORY', 'customerId is required');
          const c = (await run('SELECT * FROM customers WHERE customer_id=?', [cid]))[0];
          if (!c) throw new EsbError('NOT_FOUND', `Customer ${cid} not found`);
          if (c.status !== 'ACTIVE') throw new EsbError('BUSINESS', `Customer is ${c.status}`);
          m = msisdn(r.need('MSISDN', 'serviceNumber', 'RESOURCE_VALUE'));
          const n = (await run('SELECT * FROM number_pool WHERE msisdn=? FOR UPDATE', [m]))[0];
          if (!n || n.status !== 'RESERVED') throw new EsbError('BUSINESS', `Number ${m} must be RESERVED first (ReserveUnreserveNumber)`);
          const iccid = r.need('ICCID', 'SIM');
          const s = (await run('SELECT * FROM sims WHERE iccid=? FOR UPDATE', [iccid]))[0];
          if (!s || s.status !== 'AVAILABLE') throw new EsbError('BUSINESS', `SIM ${iccid} is not available`);
          const base = prods.find((p) => p.category !== 'ADDON');
          if (!base) throw new EsbError('BUSINESS', 'Cart needs one base plan');
          const pay = activity.endsWith('POSTPAID') ? 'Postpaid' : 'Prepaid';
          if (base.line_type !== pay) throw new EsbError('BUSINESS', `${base.product_id} is a ${base.line_type} plan`);
          const acc = (await run('SELECT account_number FROM billing_accounts WHERE customer_id=? LIMIT 1', [cid]))[0];
          await run("UPDATE number_pool SET status='ASSIGNED' WHERE msisdn=?", [m]);
          await run("UPDATE sims SET status='IN_USE' WHERE iccid=?", [iccid]);
          await run("INSERT INTO subscriptions VALUES (?,?,?,'Mobile',?,?,?,'ACTIVE',CURDATE())", [m, cid, acc.account_number, pay, base.product_id, iccid]);
          await run('INSERT INTO balances (msisdn,main_balance,expiry_date) VALUES (?,0,DATE_ADD(CURDATE(),INTERVAL 30 DAY))', [m]);
          for (const p of prods) await run('INSERT INTO customer_products (msisdn,product_id,start_date,end_date) VALUES (?,?,CURDATE(),DATE_ADD(CURDATE(),INTERVAL ? DAY))', [m, p.product_id, p.validity_days]);
        } else {
          m = msisdn(r.need('MSISDN', 'serviceNumber'));
          const s = (await run('SELECT * FROM subscriptions WHERE msisdn=? FOR UPDATE', [m]))[0];
          if (!s) throw new EsbError('NOT_FOUND', `No subscriber for ${m}`);
          if (s.status !== 'ACTIVE') throw new EsbError('BUSINESS', `Line is ${s.status}`);
          cid = s.customer_id;
          if (activity === 'SUBMIT_CART_CHANGE_SIM') {
            const iccid = r.need('ICCID', 'SIM');
            const sim = (await run('SELECT * FROM sims WHERE iccid=? FOR UPDATE', [iccid]))[0];
            if (!sim || sim.status !== 'AVAILABLE') throw new EsbError('BUSINESS', `SIM ${iccid} is not available`);
            await run("UPDATE sims SET status='AVAILABLE' WHERE iccid=?", [s.iccid]);
            await run("UPDATE sims SET status='IN_USE' WHERE iccid=?", [iccid]);
            await run('UPDATE subscriptions SET iccid=? WHERE msisdn=?', [iccid, m]);
          } else {
            const total = prods.reduce((a, p) => a + Number(p.price), 0);
            if (s.payment_type === 'Prepaid') {
              const b = (await run('SELECT main_balance FROM balances WHERE msisdn=? FOR UPDATE', [m]))[0];
              if (!b || b.main_balance < total) throw new EsbError('BUSINESS', `Insufficient balance: OMR ${b ? b.main_balance : 0} < ${total.toFixed(3)}`);
              await run('UPDATE balances SET main_balance=main_balance-? WHERE msisdn=?', [total, m]);
            }
            for (const p of prods) {
              if (p.line_type !== s.payment_type || p.product_type !== s.line_type) throw new EsbError('BUSINESS', `${p.product_id} does not fit a ${s.payment_type} ${s.line_type} line`);
              if (activity === 'SUBMIT_CART_CHANGE_PLAN') {
                if (p.category === 'ADDON') throw new EsbError('BUSINESS', 'CHANGE_PLAN needs a base plan');
                await run("UPDATE customer_products SET status='ENDED', end_date=CURDATE() WHERE msisdn=? AND product_id=? AND status='ACTIVE'", [m, s.plan_id]);
                await run('UPDATE subscriptions SET plan_id=? WHERE msisdn=?', [p.product_id, m]);
              }
              await run('INSERT INTO customer_products (msisdn,product_id,start_date,end_date) VALUES (?,?,CURDATE(),DATE_ADD(CURDATE(),INTERVAL ? DAY))', [m, p.product_id, p.validity_days]);
              await run("INSERT INTO purchases (msisdn,product_id,amount,channel,purchased_at) VALUES (?,?,?,?,NOW())", [m, p.product_id, p.price, r.get('CHANNEL') || 'mobileApp']);
            }
          }
        }
        await run("INSERT INTO orders VALUES (?,?,?,?,'COMPLETED',?,NOW())", [orderNo, cid || null, m || null, activity, JSON.stringify(r.payload)]);
        return { orderReqNumber: orderNo, resultingState: 'COMPLETED', msisdn: m, customerId: cid, items: its };
      });
    },
  },
  {
    name: 'UploadDocument', module: 'documentmgmt-app', interfaceId: 'DocumentMgmt.UploadDocuments.ReqResp.REST',
    path: '/documentmgmt-app/v1/docs/upload', activities: ['UPLOAD_DOCUMENTS'], sb: 'CSI EShopServices',
    async handler({ r }) {
      const cid = r.need('customerId', 'CUSTOMERID'); const type = r.need('documentType', 'DOCUMENT_TYPE'); const name = r.need('fileName', 'FILE_NAME');
      const content = r.get('content', 'base64Content', 'FILE_CONTENT');
      if (content && Buffer.from(String(content), 'base64').length > 5 * 1024 * 1024) throw new EsbError('INVALID', 'File larger than 5 MB');
      if (!(await one('SELECT 1 x FROM customers WHERE customer_id=?', [cid]))) throw new EsbError('NOT_FOUND', `Customer ${cid} not found`);
      const res = await tx((run) => run('INSERT INTO documents (customer_id,doc_type,file_name,uploaded_at) VALUES (?,?,?,NOW())', [cid, type, name]));
      return { documentId: `DOC-${res.insertId}`, customerId: cid, documentType: type, fileName: name, status: 'UPLOADED' };
    },
  },
];
