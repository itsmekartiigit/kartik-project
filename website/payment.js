(() => {
  const notice = document.getElementById('paymentNotice')
  let busy = false
  let sdk
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

  function loadSdk() {
    if (!sdk) sdk = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js'
      script.onload = () => resolve(window.Cashfree)
      script.onerror = () => { sdk = null; reject(new Error('SDK unavailable')) }
      document.head.appendChild(script)
    })
    return sdk
  }

  async function ready() {
    for (let i = 0; i < 4; i++) {
      if (i) {
        notice.textContent = 'Connecting to checkout…'
        await wait(2500)
      }
      try {
        const response = await fetch('/checkout-health', {cache:'no-store', signal:AbortSignal.timeout(12000)})
        if (response.ok && (await response.text()).trim() === 'ok') return
      } catch { /* Only retry the read-only health check. */ }
    }
    throw new Error('Unavailable')
  }

  async function request(session, fields) {
    const sessionToken = await session.getToken()
    if (!sessionToken || session !== window.Clerk.session) throw new Error('Session changed')
    const response = await fetch('/checkout', {
      method:'POST', body:new URLSearchParams({...fields, sessionToken}),
      signal:AbortSignal.timeout(25000)
    })
    if (!response.ok) throw new Error(String(response.status))
    return response.json()
  }

  window.openPayment = async (product, quote) => {
    if (busy) return
    busy = true
    const session = window.Clerk.session
    let orderId
    const button = document.querySelector('#dbuy .buy')
    button.setAttribute('aria-disabled','true')
    notice.textContent = 'Opening Cashfree…'
    try {
      const [Cashfree] = await Promise.all([loadSdk(), ready()])
      if (location.hash !== '#' + product) return
      const order = await request(session, {product, quote})
      if (location.hash !== '#' + product || session !== window.Clerk.session) return
      if (!order.paymentSessionId || !order.orderId) throw new Error('Missing session')
      orderId = order.orderId
      notice.textContent = ''
      const result = await Cashfree({mode:order.mode}).checkout({
        paymentSessionId:order.paymentSessionId, redirectTarget:'_modal'
      })
      if (result?.redirect) return
      notice.textContent = 'Checking payment status…'
      for (let i = 0; i < 4; i++) {
        if (i) await wait(1800)
        const status = await request(session, {action:'status', orderId})
        if (status.paid === true) {
          location.replace('#payment-success')
          return
        }
        if (result?.error) break
      }
      notice.textContent = 'Payment not confirmed. If debited, check your payment status before retrying. Reference ' + orderId
    } catch (error) {
      notice.textContent = orderId ? 'Unable to confirm payment. Check before retrying. Reference ' + orderId :
        error.message === '409' ? 'The price changed. Reload the store to see the latest price.' :
        error.message === '401' ? 'Your session expired. Please sign in again.' :
        'Checkout is unavailable. Please try again later.'
    } finally {
      busy = false
      button.removeAttribute('aria-disabled')
    }
  }
})()
