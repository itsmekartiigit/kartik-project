# Kartik project (PayU backend)

- `website/index.html` is the portfolio page (hero, products, checkout).
- `payu-backend/` is the Node server that signs PayU payments. Needs Node 18 or newer, no extra packages.

## Run the backend

1. Copy `.env.example` to `.env` and fill in your PayU merchant key and salt key.
   Keep the salt only on the server. Never put it in the website.
2. `npm start`, then open `/health` to check it is running.
3. Deploy it to a Node host (Render, Railway or a VPS) so it has a public https address.
4. In the PayU dashboard, set the webhook URL to `PUBLIC_API_URL/payu/webhook`.
5. Test with PayU test keys and `PAYU_ENV=test`. Switch to live keys and `PAYU_ENV=live` when ready.

## Connect the website

Open `website/index.html`, find `var API='';` and put your backend address between the quotes
(for example `var API='https://your-backend.example.com';`). Checkout stays disabled until this is set.

## Notes

- Prices are set in `CATALOG` in `payu-backend/server.js`. Keys must match the product ids on the website.
- Paid orders are saved to `orders.jsonl`. Add file delivery (for example emailing a link) in `onPaid`.
- Only the Premiere Pro LUT Pack has checkout so far.
