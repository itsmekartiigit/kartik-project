// Local development server - Cashfree backend
// The secret key stays here on the server. Never put it in the website.
// Run: npm start (starts on port 3000)

// Read .env if it exists (for local development)
if (require('fs').existsSync('.env')) {
  for (const l of require('fs').readFileSync('.env', 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { CASHFREE_KEY, CASHFREE_SECRET, CASHFREE_ENV = 'test', SITE_URL, PUBLIC_API_URL } = process.env;
const live = CASHFREE_ENV === 'live';
const backend = process.env.RENDER_EXTERNAL_URL || PUBLIC_API_URL || 'https://kartik-cashfree-backend.onrender.com';
const storefront = SITE_URL || 'https://kartik-project-five.vercel.app';
const orders = (live ? 'https://api.cashfree.com' : 'https://sandbox.cashfree.com') + '/pg/orders';
const product = 'premiere-pro-lut-pack';
const amount = 99;
const paid = new Set();

async function requestOrder(id, data) {
  if (!CASHFREE_KEY || !CASHFREE_SECRET || /^(your_|replace_)/i.test(CASHFREE_KEY)) {
    throw new Error('Missing credentials');
  }
  const response = await fetch(orders + (id ? '/' + id : ''), {
    method: data ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'x-api-version': '2025-01-01',
      'x-client-id': CASHFREE_KEY,
      'x-client-secret': CASHFREE_SECRET
    },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    const error = new Error('Cashfree HTTP ' + response.status);
    error.gatewayStatus = response.status;
    throw error;
  }
  return response.json();
}

async function verify(id) {
  if (!/^lut_[a-f0-9]{32}$/.test(id)) return false;
  const order = await requestOrder(id);
  if (order.order_id !== id || order.order_status !== 'PAID' ||
      order.order_currency !== 'INR' || Number(order.order_amount) !== amount ||
      order.order_tags?.product !== product) return false;
  if (!paid.has(id)) {
    const buyer = order.customer_details;
    const record = { txnid: id, product, amount, name: buyer.customer_name,
      email: buyer.customer_email, phone: buyer.customer_phone, at: new Date().toISOString() };
    fs.appendFileSync(path.join(__dirname, 'orders.jsonl'), JSON.stringify(record) + '\n');
    paid.add(id);
  }
  return true;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const send = (status, text) => res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8'
  }).end(text);
  res.setHeader('Cache-Control', 'no-store');
  if (url.pathname === '/health') {
    res.setHeader('X-Cashfree-Mode', live ? 'production' : 'sandbox');
    return send(200, 'ok');
  }
  if (req.method === 'GET' && url.pathname === '/cashfree/return') {
    const ok = await verify(url.searchParams.get('order_id'));
    return res.writeHead(303, { Location: new URL(ok ? '#payment-success' : '#payment-failed', storefront).href }).end();
  }
  if (req.method !== 'POST' || !['/checkout','/cashfree/webhook'].includes(url.pathname)) {
    return send(404, 'Not found');
  }
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100000) return send(413, 'Request too large');
  }
  if (url.pathname === '/cashfree/webhook') {
    const timestamp = req.headers['x-webhook-timestamp'];
    const signature = Buffer.from(req.headers['x-webhook-signature'] || '', 'base64');
    const expected = crypto.createHmac('sha256', CASHFREE_SECRET).update(timestamp + raw).digest();
    if (!timestamp || signature.length !== expected.length ||
        !crypto.timingSafeEqual(signature, expected)) return send(401, 'Invalid signature');
    const event = JSON.parse(raw);
    if (event.type === 'PAYMENT_SUCCESS_WEBHOOK' && !await verify(event.data.order.order_id)) {
      return send(409, 'Order not confirmed');
    }
    return send(200, 'ok');
  }
  const body = Object.fromEntries(new URLSearchParams(raw));
  const name = (body.name || '').trim().slice(0, 60);
  const email = (body.email || '').trim();
  const phone = (body.phone || '').trim();
  if (body.product !== product || !name || !/^\S+@\S+\.\S+$/.test(email) || !/^\d{10}$/.test(phone)) {
    return send(400, 'Check the product, full name, email and 10-digit phone number.');
  }
  const id = 'lut_' + crypto.randomBytes(16).toString('hex');
  const order = await requestOrder(null, {
    order_id: id, order_amount: amount, order_currency: 'INR',
    order_tags: { product },
    customer_details: { customer_id: id, customer_name: name, customer_email: email, customer_phone: phone },
    order_meta: {
      return_url: new URL('/cashfree/return?order_id=' + id, backend).href,
      notify_url: new URL('/cashfree/webhook', backend).href
    }
  });
  if (!order.payment_session_id) throw new Error('Missing session');
  const session = JSON.stringify(order.payment_session_id).replace(/</g, '\\u003c');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><meta name="viewport" content="width=device-width"><title>Checkout</title>' +
    '<p id="status">Opening Cashfree checkout...</p><script src="https://sdk.cashfree.com/js/v3/cashfree.js"></script>' +
    '<script>function failed(){document.getElementById("status").textContent="Could not open checkout. Please return to the store and try again."}' +
    'try{Cashfree({mode:"' + (live ? 'production' : 'sandbox') + '"}).checkout({paymentSessionId:' +
    session + ',redirectTarget:"_self"}).then(function(r){if(r&&r.error)failed()}).catch(failed)}catch(e){failed()}</script>');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    console.error(/^Cashfree HTTP \d+$/.test(error.message) ? error.message : error.name);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
    if (req.url === '/checkout') {
      if (error.message === 'Missing credentials') return res.end('The seller needs to configure Cashfree credentials.');
      if ([401,403].includes(error.gatewayStatus)) return res.end('Cashfree denied access. The seller should check the API keys and account permissions.');
      if (error.gatewayStatus) return res.end('Cashfree rejected checkout (HTTP ' + error.gatewayStatus + '). Please contact the seller.');
      if (error.code === 'ERR_INVALID_URL') return res.end('The seller needs to configure the checkout return URL.');
    }
    res.end('Cashfree could not process this request. Please contact the seller before retrying.');
  });
});
if (require.main === module) server.listen(process.env.PORT || 3000);
module.exports = server;
