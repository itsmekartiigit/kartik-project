const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(process.env, { MONGODB_URI:'', CASHFREE_KEY:'test', CASHFREE_SECRET:'secret', CASHFREE_ENV:'test',
  SITE_URL:'https://shop.example', PUBLIC_API_URL:'https://backend.example' });
const catalog = require('./catalog.json');
const server = require('./server');

test('checkout and verified return', async t => {
  const previous = catalog.slice();
  catalog.splice(0, catalog.length, {
    sw:'premiere-pro', slug:'lut-pack', price:12, original:1, visible:true, cash:true
  });
  t.after(() => catalog.splice(0, catalog.length, ...previous));
  const { generateKeyPair, exportJWK, SignJWT } = await import('jose');
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const issuer = 'https://concrete-sunbeam-2915.clerk.accounts.dev';
  const sign = (origin, expiry='1m') => new SignJWT({sid:'sess_test',azp:origin})
    .setProtectedHeader({alg:'RS256'}).setIssuer(issuer).setSubject('user_buyer')
    .setNotBefore(0).setExpirationTime(expiry).sign(privateKey);
  const request = fetch;
  let order, writes = 0;
  const fs = require('fs');
  const exists = fs.existsSync, read = fs.readFileSync;
  let log = JSON.stringify({userId:'user_other', txnid:'other', product:'other'}) + '\n';
  t.mock.method(fs, 'appendFileSync', (_, data) => { writes++; log += data; });
  t.mock.method(fs, 'existsSync', file => String(file).endsWith('orders.jsonl') || exists(file));
  t.mock.method(fs, 'readFileSync', (file, ...args) =>
    String(file).endsWith('orders.jsonl') ? log : read(file, ...args));
  t.mock.method(global, 'fetch', async (url, options) => {
    if (String(url) === issuer+'/.well-known/jwks.json') return Response.json({keys:[jwk]});
    assert.ok(url.startsWith('https://sandbox.cashfree.com/pg/orders'));
    if (options.method === 'POST') {
      order = JSON.parse(options.body);
      return Response.json({payment_session_id:'session_test'});
    }
    return Response.json(order);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const health = await request(base + '/health');
  assert.equal(health.headers.get('x-cashfree-mode'), 'sandbox');
  assert.equal(await health.text(), 'ok');
  const body = new URLSearchParams({product:'premiere-pro-lut-pack', amount:'99'});
  for (const token of ['', 'invalid', await sign('https://other.example'), await sign('https://shop.example', 1)]) {
    body.set('sessionToken',token);
    assert.equal((await request(base+'/checkout', {method:'POST',body})).status,401);
    assert.equal(order, undefined);
  }
  body.set('sessionToken',await sign('https://shop.example'));
  body.set('quote','99');
  assert.equal((await request(base+'/checkout', {method:'POST',body})).status,409);
  body.set('quote','1');
  catalog[0].visible = false;
  assert.equal((await request(base+'/checkout', {method:'POST',body})).status,400);
  catalog[0].visible = true;
  const response = await request(base+'/checkout', {method:'POST', body});
  assert.deepEqual(await response.json(), {orderId:order.order_id, paymentSessionId:'session_test', mode:'sandbox'});
  assert.equal(order.customer_details.customer_name, undefined);
  assert.equal(order.customer_details.customer_email, undefined);
  const status = async () => {
    const query = new URLSearchParams({ action:'status', orderId:order.order_id, sessionToken:body.get('sessionToken') });
    const result = await request(base+'/checkout', {method:'POST',body:query});
    return (await result.json()).paid;
  };
  assert.equal(await status(), false);
  assert.equal(order.customer_details.customer_id, 'user_buyer');
  assert.equal(order.order_amount, 1);
  const check = async () => (await request(base+'/cashfree/return?order_id='+order.order_id,
    {redirect:'manual'})).headers.get('location');
  assert.match(await check(), /payment-failed/);
  order.order_status = 'PAID';
  order.order_amount = 99;
  assert.match(await check(), /payment-failed/);
  assert.equal(writes, 0);
  order.order_amount = 1;
  order.customer_details.customer_id='user_other';
  assert.equal(await status(),false);
  assert.equal(writes,0);
  order.customer_details.customer_id='user_buyer';
  assert.equal(await status(),true);
  assert.match(await check(), /payment-success/);
  await check();
  assert.equal(writes, 1);
  const query = new URLSearchParams({action:'orders',sessionToken:body.get('sessionToken')});
  const history = await request(base+'/checkout',{method:'POST',body:query});
  const {orders} = await history.json();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].orderId, order.order_id);
  assert.equal(orders[0].product, 'premiere-pro-lut-pack');
  assert.equal(orders[0].amount, 1);
  query.set('action','download');
  query.set('orderId','other');
  assert.equal((await request(base+'/checkout',{method:'POST',body:query})).status,404);
  assert.equal((await request(base+'/cashfree/webhook',{method:'POST',body:'{}'})).status,401);
});
