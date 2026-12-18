// Minimal PayU backend. Node 18+, no dependencies.
// The salt key stays here on the server. Never put it in the website.
const http = require('http'), crypto = require('crypto'), fs = require('fs');

if (fs.existsSync('.env')) {
  for (const l of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
const { PAYU_KEY, PAYU_SALT, PAYU_ENV = 'test', SITE_URL, PUBLIC_API_URL, PORT = process.env.PORT || 3000 } = process.env;
if (!PAYU_KEY || !PAYU_SALT || !SITE_URL || !PUBLIC_API_URL) { console.error('Set PAYU_KEY, PAYU_SALT, SITE_URL and PUBLIC_API_URL'); process.exit(1); }
const PAYU_URL = PAYU_ENV === 'live' ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment';

// Prices live here, so a customer cannot change the amount. Keys match the website's product ids.
const CATALOG = {
  'premiere-pro-lut-pack': { name: 'Premiere Pro LUT Pack', amount: '99.00' },
};

const sha = (s) => crypto.createHash('sha512').update(s).digest('hex');
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function readBody(req) {
  return new Promise((res) => {
    let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e5) req.destroy(); });
    req.on('end', () => {
      try {
        if ((req.headers['content-type'] || '').includes('json')) return res(JSON.parse(b || '{}'));
        res(Object.fromEntries(new URLSearchParams(b)));
      } catch { res({}); }
    });
  });
}

// Request hash: key|txnid|amount|productinfo|firstname|email|udf1..udf5||||||salt
const requestHash = (f) => sha([f.key, f.txnid, f.amount, f.productinfo, f.firstname, f.email, f.udf1, '', '', '', '', '', '', '', '', '', PAYU_SALT].join('|'));

// Response hash: salt|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key
function responseValid(p) {
  const parts = [PAYU_SALT, p.status, '', '', '', '', '', p.udf5 || '', p.udf4 || '', p.udf3 || '', p.udf2 || '', p.udf1 || '', p.email, p.firstname, p.productinfo, p.amount, p.txnid, p.key];
  if (p.additionalCharges) parts.unshift(p.additionalCharges);
  return !!p.hash && sha(parts.join('|')) === String(p.hash).toLowerCase() && p.key === PAYU_KEY;
}

const paid = new Set();
function markPaid(p) {
  const item = CATALOG[p.udf1];
  if (!item || Number(p.amount) !== Number(item.amount) || p.status !== 'success') return false;
  if (paid.has(p.txnid)) return true;
  paid.add(p.txnid);
  const order = { txnid: p.txnid, product: p.udf1, amount: p.amount, name: p.firstname, email: p.email, phone: p.phone, at: new Date().toISOString() };
  fs.appendFileSync('orders.jsonl', JSON.stringify(order) + '\n');
  onPaid(order);
  return true;
}
// Add your delivery here, for example email the download link to order.email.
function onPaid(order) { console.log('PAID', order); }

http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && url === '/health') return res.end('ok');

  if (req.method === 'POST' && url === '/checkout') {
    const b = await readBody(req), item = CATALOG[b.product];
    const name = String(b.name || '').trim().slice(0, 60), email = String(b.email || '').trim(), phone = String(b.phone || '').trim();
    if (!item || !name || !/^\S+@\S+\.\S+$/.test(email) || !/^\d{10}$/.test(phone)) { res.statusCode = 400; return res.end('Invalid details'); }
    const f = { key: PAYU_KEY, txnid: 'T' + Date.now() + crypto.randomBytes(4).toString('hex'), amount: item.amount, productinfo: item.name, firstname: name, email, phone, udf1: b.product, surl: PUBLIC_API_URL + '/payu/success', furl: PUBLIC_API_URL + '/payu/failure' };
    f.hash = requestHash(f);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end('<!doctype html><title>Redirecting to PayU</title><body onload="document.forms[0].submit()"><form method="POST" action="' + PAYU_URL + '">' +
      Object.entries(f).map(([k, v]) => '<input type="hidden" name="' + k + '" value="' + esc(v) + '">').join('') + '<noscript><button>Continue to PayU</button></noscript></form>Redirecting to PayU...</body>');
  }

  if (req.method === 'POST' && (url === '/payu/success' || url === '/payu/failure')) {
    const p = await readBody(req);
    const ok = responseValid(p) && markPaid(p);
    res.statusCode = 303; res.setHeader('Location', SITE_URL + (ok ? '#payment-success' : '#payment-failed')); return res.end();
  }

  // Set this URL as the webhook in the PayU dashboard.
  if (req.method === 'POST' && url === '/payu/webhook') {
    const p = await readBody(req);
    if (responseValid(p)) markPaid(p);
    res.statusCode = 200; return res.end('ok');
  }
  res.statusCode = 404; res.end('Not found');
}).listen(PORT, () => console.log('PayU backend on ' + PORT + ' (' + PAYU_ENV + ')'));
