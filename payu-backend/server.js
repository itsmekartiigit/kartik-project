// Local development server - Cashfree backend
// The secret key stays here on the server. Never put it in the website.
// Run: npm start (starts on port 3000)

// Read .env if it exists (for local development)
if (require('fs').existsSync('.env')) {
  for (const l of require('fs').readFileSync('.env', 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const verifySession = require('./session');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { CASHFREE_KEY, CASHFREE_SECRET, CASHFREE_ENV = 'test', SITE_URL, PUBLIC_API_URL } = process.env;
const live = CASHFREE_ENV === 'live';
const backend = process.env.RENDER_EXTERNAL_URL || PUBLIC_API_URL || 'https://kartik-cashfree-backend.onrender.com';
const storefront = SITE_URL || 'https://kartik-project-five.vercel.app';
const orders = (live ? 'https://api.cashfree.com' : 'https://sandbox.cashfree.com') + '/pg/orders';
const catalog = require('./catalog.json');

const atlas = require('./atlas');
const useAtlas = !!process.env.MONGODB_URI;
const adminOrigin = process.env.ADMIN_ORIGIN || 'https://kartik-studio-admin.vercel.app';
const getItems = async () => useAtlas ? (await (await atlas()).catalog(catalog)).items : catalog;
const paid = new Set();
const orderLog = path.join(__dirname, 'orders.jsonl');
function zipPath(product) {
  if (!/^[a-z0-9-]+$/.test(product)) return null;
  const file = path.join(__dirname, 'downloads', product + '.zip');
  return fs.statSync(file, {throwIfNoEntry:false})?.isFile() ? file : null;
}

function purchases(userId) {
  if (!fs.existsSync(orderLog)) return [];
  const records = new Map();
  for (const line of fs.readFileSync(orderLog, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const {userId: owner, txnid, product, amount, at} = JSON.parse(line);
    if (owner === userId && !records.has(txnid)) {
      records.set(txnid, {orderId:txnid, product, amount, at, available:!!zipPath(product)});
    }
  }
  return [...records.values()].reverse();
}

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

async function verify(id, userId) {
  if (!/^lut_[a-f0-9]{32}$/.test(id)) return false;
  const order = await requestOrder(id);
  if (userId && order.customer_details?.customer_id !== userId) return false;
  const product = order.order_tags?.product;
  const amount = Number(order.order_tags?.price ?? (product === 'premiere-pro-lut-pack' ? 1 : 0));
  if (!product || !Number.isSafeInteger(amount) || amount < 1) return false;
  if (order.order_id !== id || order.order_status !== 'PAID' ||
      order.order_currency !== 'INR' || Number(order.order_amount) !== amount ||
      order.order_tags?.product !== product) return false;
  if (useAtlas) {
    await (await atlas()).record({txnid:id, product, amount, userId:order.customer_details.customer_id, at:new Date().toISOString()});
  } else if (!paid.has(id)) {
    const buyer = order.customer_details;
    const record = { txnid: id, product, amount, userId: buyer.customer_id, name: buyer.customer_name,
      email: buyer.customer_email, phone: order.order_tags?.checkout === 'modal' ? undefined : buyer.customer_phone, at: new Date().toISOString() };
    fs.appendFileSync(orderLog, JSON.stringify(record) + '\n');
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
  if (url.pathname === '/admin-store') {
    if (!useAtlas) return send(503,'Atlas unavailable');
    try { return await require('./admin-api')(req,res,send); }
    catch (error) {
      console.error('Admin storage',error.name);
      return send(503,'Storage unavailable');
    }
  }
  if (url.pathname.startsWith('/product-images/') && useAtlas && req.method === 'GET') {
    return require('./product-images').serve((await atlas()).db,url.pathname.slice('/product-images/'.length),res);
  }
  if (url.pathname === '/store-products' && req.method === 'GET') {
    const data = useAtlas ? await (await atlas()).catalog(catalog) : {items:catalog,categories:require('./categories').local()};
    const items = data.items.filter(p=>p.visible);
    const result = url.searchParams.has('categories') ? {items,categories:data.categories || []} : items;
    return send(200, JSON.stringify(result), 'application/json');
  }
  if (url.pathname.startsWith('/product-videos/') && useAtlas && ['GET','HEAD'].includes(req.method))
    return require('./videos').serve((await atlas()).db,url.pathname.slice(16),req,res)
  if (['/admin-video','/admin-zip'].includes(url.pathname) && useAtlas) {
    if (req.headers.origin !== adminOrigin) return send(403,'Unknown origin');
    res.setHeader('Access-Control-Allow-Origin',adminOrigin);
    res.setHeader('Access-Control-Allow-Methods','POST');
    res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
    res.setHeader('Vary','Origin');
    if (req.method === 'OPTIONS') return send(204,'');
    const token = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || '');
    if (req.method !== 'POST' || !token) return send(403,'Invalid upload ticket');
    if(url.pathname==='/admin-video'){
      const db=(await atlas()).db
      const videos=require('./videos')
      if(!await videos.consume(db,token[1]))return send(403,'Expired video upload')
      return videos.upload(db,req,res)
    }
    const saved = await (await atlas()).upload(token[1],req,Number(req.headers['content-length']));
    return saved ? send(200,'Saved') : send(400,'Upload expired or invalid');
  }
  if (url.pathname === '/health') {
    res.setHeader('X-Storage', useAtlas ? 'atlas' : 'local');
    res.setHeader('X-Orders-API', '1');
    res.setHeader('X-Category-API', '2');
    res.setHeader('X-Checkout-Pricing', 'listing-coupons-v1');
    res.setHeader('X-Cashfree-Mode', live ? 'production' : 'sandbox');
    return send(200, 'ok');
  }
  if (req.method === 'GET' && url.pathname === '/cashfree/return') {
    const ok = await verify(url.searchParams.get('order_id'));
    const target = ok ? '#payment-success/' + url.searchParams.get('order_id') : '#payment-failed';
    return res.writeHead(303, { Location: new URL(target, storefront).href }).end();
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
  const userId = await verifySession(body.sessionToken, storefront);
  if (!userId) return send(401, 'Please sign in to the store again before purchasing.');
  const json = data => res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(data));
  if (body.action === 'status') {
    return json({ paid: await verify(body.orderId, userId) });
  }
  if (body.action === 'orders') return json({orders:useAtlas ? await (await atlas()).history(userId) : purchases(userId)});
  if (body.action === 'download' && useAtlas) {
    const file = await (await atlas()).download(userId,body.orderId);
    if (!file) return send(404,'File unavailable');
    if (!await verify(body.orderId,userId)) return send(403,'Payment not confirmed');
    res.writeHead(200,{'Content-Type':'application/zip','Content-Length':file.size,
      'Content-Disposition':'attachment; filename="'+file.product+'.zip"'});
    const stream=file.open();
    res.on('close',()=>stream.destroy());
    return stream.on('error',()=>res.destroy()).pipe(res);
  }
  if (body.action === 'download') {
    const order = purchases(userId).find(item => item.orderId === body.orderId);
    const file = order && zipPath(order.product);
    if (!file) return send(404, 'File unavailable');
    if (!await verify(order.orderId, userId)) return send(403, 'Payment not confirmed');
    res.writeHead(200, {'Content-Type':'application/zip',
      'Content-Disposition':'attachment; filename="' + order.product + '.zip"'});
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    return;
  }
  if (body.action && body.action !== "quote") return send(400, 'Unknown action');
  const product = body.product;
  const item = (await getItems()).find(p => p.visible && p.cash && p.sw + '-' + p.slug === product);
  if (!item) return send(400, 'Product is unavailable.');
  const pricing = await require('./coupons').quote(useAtlas ? (await atlas()).db : null, item, body.coupon);
  if (!pricing) return send(422, 'Coupon unavailable for this product.');
  if (body.action === 'quote') return json(pricing);
  const {amount, listing} = pricing;
  if (Number(body.quote) !== amount || (body.listing !== undefined && Number(body.listing) !== listing)) return send(409, 'Price changed. Refresh the store before paying.');
  const id = 'lut_' + crypto.randomBytes(16).toString('hex');
  const order = await requestOrder(null, {
    order_id: id, order_amount: amount, order_currency: 'INR',
    order_tags: { product, price: String(amount), checkout: 'modal' },
    // Cashfree requires a phone field even for digital orders without contact details.
    customer_details: { customer_id: userId, customer_phone: process.env.CASHFREE_PLACEHOLDER_PHONE || '0000000000' },
    order_meta: {
      return_url: new URL('/cashfree/return?order_id=' + id, backend).href,
      notify_url: new URL('/cashfree/webhook', backend).href
    }
  });
  if (!order.payment_session_id) throw new Error('Missing session');
  return json({ orderId: id, paymentSessionId: order.payment_session_id,
    mode: live ? 'production' : 'sandbox' });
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
