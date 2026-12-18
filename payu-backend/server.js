// Local development server - PayU backend
// The salt key stays here on the server. Never put it in the website.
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

const { PAYU_KEY, PAYU_SALT, PAYU_ENV = 'test', SITE_URL, PUBLIC_API_URL } = process.env;
const PAYU_URL = PAYU_ENV === 'live' ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment';

// Prices live here, keys match website product ids
const CATALOG = {
  'premiere-pro-lut-pack': { name: 'Premiere Pro LUT Pack', amount: '99.00' },
};

const sha = (s) => crypto.createHash('sha512').update(s).digest('hex');
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Request hash: key|txnid|amount|productinfo|firstname|email|udf1..udf5||||||salt
const requestHash = (f) => sha([f.key, f.txnid, f.amount, f.productinfo, f.firstname, f.email, f.udf1, '', '', '', '', '', '', '', '', '', PAYU_SALT].join('|'));

// Response hash validation
function responseValid(p) {
  const parts = [PAYU_SALT, p.status, '', '', '', '', '', p.udf5 || '', p.udf4 || '', p.udf3 || '', p.udf2 || '', p.udf1 || '', p.email, p.firstname, p.productinfo, p.amount, p.txnid, p.key];
  if (p.additionalCharges) parts.unshift(p.additionalCharges);
  return !!p.hash && sha(parts.join('|')) === String(p.hash).toLowerCase() && p.key === PAYU_KEY;
}

// In-memory payment tracking
const paid = new Set();
function markPaid(p) {
  const item = CATALOG[p.udf1];
  if (!item || Number(p.amount) !== Number(item.amount) || p.status !== 'success') return false;
  if (paid.has(p.txnid)) return true;
  paid.add(p.txnid);
  const order = { txnid: p.txnid, product: p.udf1, amount: p.amount, name: p.firstname, email: p.email, phone: p.phone, at: new Date().toISOString() };
  console.log('PAID', order);
  fs.appendFileSync(path.join(__dirname, 'orders.jsonl'), JSON.stringify(order) + '\n');
  return true;
}

// Parse URL-encoded body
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

// CORS headers
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

const server = http.createServer(async (req, res) => {
  cors(res);

  if (req.method === 'OPTIONS') {
    return res.writeHead(204).end();
  }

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

    if (!item || !name || !/^\S+@\S+\.\S+$/.test(email) || !/^\d{10}$/.test(phone)) {
      return res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Invalid details');
    }

    const f = {
      key: PAYU_KEY,
      txnid: 'T' + Date.now() + crypto.randomBytes(4).toString('hex'),
      amount: item.amount,
      productinfo: item.name,
      firstname: name,
      email,
      phone,
      udf1: product,
      surl: PUBLIC_API_URL + '/payu/success',
      furl: PUBLIC_API_URL + '/payu/failure'
    };
    f.hash = requestHash(f);

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><title>Redirecting to PayU</title><body onload="document.forms[0].submit()"><form method="POST" action="' + PAYU_URL + '">' +
      Object.entries(f).map(([k, v]) => '<input type="hidden" name="' + k + '" value="' + esc(v) + '">').join('') + '<noscript><button>Continue to PayU</button></noscript></form>Redirecting to PayU...</body>');
  }

  // POST /payu/success or /payu/failure
  if (req.method === 'POST' && (pathname === '/payu/success' || pathname === '/payu/failure')) {
    const body = await parseBody(req);
    const ok = responseValid(body) && markPaid(body);
    res.writeHead(303, { 'Location': SITE_URL + (ok ? '#payment-success' : '#payment-failed') });
    return res.end();
  }

  // POST /payu/webhook
  if (req.method === 'POST' && pathname === '/payu/webhook') {
    const body = await parseBody(req);
    if (responseValid(body)) markPaid(body);
    return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`PayU backend running on http://localhost:${PORT}`));