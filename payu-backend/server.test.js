const test = require('node:test');
const assert = require('node:assert/strict');
Object.assign(process.env, { CASHFREE_KEY:'test', CASHFREE_SECRET:'secret', CASHFREE_ENV:'test',
  SITE_URL:'https://shop.example', PUBLIC_API_URL:'https://backend.example' });
const server = require('./server');

test('checkout and verified return', async t => {
  const request = fetch;
  let order, writes = 0;
  t.mock.method(require('fs'), 'appendFileSync', () => writes++);
  t.mock.method(global, 'fetch', async (url, options) => {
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
  const body = new URLSearchParams({name:'Buyer', email:'buyer@example.com', phone:'9000000000',
    product:'premiere-pro-lut-pack', amount:'1'});
  const response = await request(base+'/checkout', {method:'POST', body});
  assert.match(await response.text(), /paymentSessionId:"session_test"/);
  assert.equal(order.order_amount, 99);
  const check = async () => (await request(base+'/cashfree/return?order_id='+order.order_id,
    {redirect:'manual'})).headers.get('location');
  assert.match(await check(), /payment-failed/);
  order.order_status = 'PAID';
  order.order_amount = 1;
  assert.match(await check(), /payment-failed/);
  assert.equal(writes, 0);
  order.order_amount = 99;
  assert.match(await check(), /payment-success/);
  await check();
  assert.equal(writes, 1);
  assert.equal((await request(base+'/cashfree/webhook',{method:'POST',body:'{}'})).status,401);
});
