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
const CASHFREE_URL = CASHFREE_ENV === 'live' ? 'https://secure.cashfree.com/payments/collection' : 'https://test.cashfree.com/payments/collection';

// Prices live here, keys match website product ids
const CATALOG = {
  'premiere-pro-lut-pack': { name: 'Premiere Pro LUT Pack', amount: '99.00' },
};

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Cashfree signature: key|txnid|amount|productinfo|customer|email|udf1|udf2|udf3|udf4|udf5|salt
const cashfreeSignature = (f) => sha([f.key, f.txnid, f.amount, f.productinfo, f.customer, f.email, f.udf1, f.udf2, f.udf3, f.udf4, f.udf5, CASHFREE_SECRET].join('|'));

function responseValid(p) {
  const parts = [CASHFREE_SECRET, p.status, '', '', '', '', p.customer, p.email, p.udf5, p.udf4, p.udf3, p.udf2, p.udf1, p.amount, p.txnid, p.key];
  if (p.additionalCharges) parts.unshift(p.additionalCharges);
  return !!p.signature && sha(parts.join('|')) === String(p.signature).toLowerCase() && p.key === CASHFREE_KEY;
}

const paid = new Set();
function markPaid(p) {
  const item = CATALOG[p.udf1];
  if (!item || Number(p.amount) !== Number(item.amount) || p.status !== 'success') return false;
  if (paid.has(p.txnid)) return true;
  paid.add(p.txnid);
  const order = { txnid: p.txnid, product: p.udf1, amount: p.amount, name: p.customer, email: p.email, phone: p.phone, at: new Date().toISOString() };
  console.log('PAID', order);
  fs.appendFileSync(path.join(__dirname, 'orders.jsonl'), JSON.stringify(order) + '\n');
  return true;
}

function parseBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; if (data.length > 1e5) req.destroy(); });
    req.on('end', () => {
      try {
        resolve(Object.fromEntries(new URLSearchParams(data)));
      } catch { resolve({}); }
    });
  });
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

const server = http.createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { return res.writeHead(204).end(); }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  // Health check
  if (req.method === 'GET' && pathname === '/health') {
    return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
  }

  // POST /checkout
  if (req.method === 'POST' && pathname === '/checkout') {
    const body = await parseBody(req);
    const product = body.product;
    const item = CATALOG[product];
    const name = String(body.name || '').trim().slice(0, 60);
    const email = String(body.email || '').trim();
    const phone = String(body.phone || '').trim();
    const customer = String(body.customer || '').trim();

    if (!item || !name || !/^\S+@\S+\.\S+$/.test(email) || !/^\d{10}$/.test(phone) || !customer) {
      return res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Invalid details');
    }

    const f = {
      key: CASHFREE_KEY,
      txnid: 'T' + Date.now() + crypto.randomBytes(4).toString('hex'),
      amount: item.amount,
      productinfo: item.name,
      customer,
      email,
      phone,
      udf1: product,
      surl: PUBLIC_API_URL + '/cashfree/success',
      furl: PUBLIC_API_URL + '/cashfree/failure'
    };
    f.signature = cashfreeSignature(f);

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><title>Redirecting to Cashfree</title><body onload="document.forms[0].submit()"><form method="POST" action="' + CASHFREE_URL + '">' +
      Object.entries(f).map(([k, v]) => '<input type="hidden" name="' + k + '" value="' + esc(v) + '">').join('') + '<noscript><button>Continue to Cashfree</button></noscript></form>Redirecting to Cashfree...</body>');
  }

  // POST /cashfree/success or /cashfree/failure
  if (req.method === 'POST' && (pathname === '/cashfree/success' || pathname === '/cashfree/failure')) {
    const body = await parseBody(req);
    const ok = responseValid(body) && markPaid(body);
    res.writeHead(303, { 'Location': SITE_URL + (ok ? '#payment-success' : '#payment-failed') });
    return res.end();
  }

  // POST /cashfree/webhook
  if (req.method === 'POST' && pathname === '/cashfree/webhook') {
    const body = await parseBody(req);
    if (responseValid(body)) markPaid(body);
    return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Cashfree backend running on http://localhost:${PORT}`));