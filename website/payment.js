(() => {
  const notice = document.getElementById('paymentNotice')
  let busy = false
  let sdk
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const loader = document.getElementById('paymentLoader')
  const clock = document.getElementById('paymentTime')
  loader.addEventListener('cancel', event => event.preventDefault())

  function showLoading(target, text) {
    const label = document.createElement('span')
    label.className = 'waitLabel'
    label.setAttribute('role', 'status')
    label.textContent = text
    target.replaceChildren(label)
  }
  async function withCountdown(checking, work) {
    const duration = checking ? 30000 : 90000
    const deadline = Date.now() + duration
    const controller = new AbortController()
    loader.querySelector('.paymentStep').textContent = checking ? 'Payment status' : 'Cashfree checkout'
    document.getElementById('paymentMessage').textContent = checking
      ? 'We’re checking your payment status. Please do not reload the page.'
      : 'We’re redirecting you to the payment page. Please do not reload the page.'
    function tick() {
      const left = Math.max(0, deadline - Date.now())
      const seconds = Math.ceil(left / 1000)
      clock.textContent = '0' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
      loader.style.setProperty('--remaining', (100 * left / duration) + '%')
    }
    tick()
    loader.showModal()
    const timer = setInterval(tick, 200)
    let timeout
    try {
      const expired = new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort()
          reject(new Error('Timeout'))
        }, duration)
      })
      return await Promise.race([work(controller.signal), expired])
    } finally {
      clearTimeout(timeout)
      clearInterval(timer)
      controller.abort()
      loader.close()
    }
  }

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

  async function ready(signal) {
    for (let i = 0; i < 4; i++) {
      if (i) await wait(2500)
      signal.throwIfAborted()
      try {
        const response = await fetch('/checkout-health', {cache:'no-store', signal:AbortSignal.any([signal, AbortSignal.timeout(12000)])})
        if (response.ok && (await response.text()).trim() === 'ok') return
      } catch { /* Only retry the read-only health check. */ }
    }
    throw new Error('Unavailable')
  }

  async function request(session, fields, signal) {
    signal.throwIfAborted()
    const sessionToken = await session.getToken()
    if (!sessionToken || session !== window.Clerk.session) throw new Error('Session changed')
    const response = await fetch('/checkout', {
      method:'POST', body:new URLSearchParams({...fields, sessionToken}),
      signal:AbortSignal.any([signal, AbortSignal.timeout(fields.action === 'download' ? 900000 : 25000)])
    })
    if (!response.ok) throw new Error(String(response.status))
    if (fields.action === 'download') {
      if (!response.headers.get('content-type')?.startsWith('application/zip')) throw new Error('File unavailable')
      return response.blob()
    }
    return response.json()
  }

  const success = document.getElementById('purchaseSuccess')
  const orders = document.getElementById('ordersDialog')
  const list = document.getElementById('purchaseList')
  const toast = document.getElementById('paymentToast')
  let toastTimer
  let owner
  document.querySelectorAll('.purchaseDialog .dismiss').forEach(button => {
    button.onclick = () => button.closest('dialog').close()
  })
  function unconfirmed() {
    clearTimeout(toastTimer)
    toast.hidden = false
    toastTimer = setTimeout(() => { toast.hidden = true }, 7500)
  }
  function celebrate(session) {
    if (session !== window.Clerk.session) return
    owner = session.id
    toast.hidden = true
    success.showModal()
    document.getElementById('viewOrders').focus()
    confetti(success)
  }
  function confetti(dialog, anchor) {
    if (!dialog.open || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const burst = dialog.querySelector('.confetti')
    const origin = anchor ? anchor.getBoundingClientRect().top - burst.getBoundingClientRect().top : burst.clientHeight * .48
    const count = anchor ? 34 : 94
    burst.replaceChildren()
    for (let i = 0; i < count; i++) {
      const paper = document.createElement('i')
      const side = i % 2 ? 1 : -1
      const x = side * burst.clientWidth * (.12 + Math.random() * .8)
      const height = anchor ? 55 + Math.random() * 85 : 95 + Math.random() * 145
      paper.style.top = origin + 'px'
      if (i % 4 === 0) paper.style.borderRadius = '50%'
      paper.style.left = side > 0 ? '5%' : '95%'
      paper.style.background = ['#ff8032','#ffd666','#53e69d','#a990ff','#fff4ea'][i % 5]
      burst.append(paper)
      const frames = Array.from({length:25}, (_, n) => {
        const t = n / 24
        const y = height * (4 * t * t - 4 * t) + (anchor ? 125 : 250) * t * t
        return {transform:'translate(' + x*t + 'px,' + y + 'px) rotate(' + side*720*t + 'deg) rotateX(' + 990*t + 'deg)',
          opacity:Math.min(1, (1-t)*4)}
      })
      paper.animate(frames, {duration:(anchor ? 750 : 1350) + Math.random()*500, delay:Math.random()*140, fill:'both'})
        .onfinish = () => paper.remove()
    }
  }
  window.paymentReturn = async orderId => {
    const session = window.Clerk?.session
    if (!session || !orderId) return unconfirmed()
    try {
      const result = await withCountdown(true, signal => request(session, {action:'status', orderId}, signal))
      if (result.paid === true) return celebrate(session)
    } catch { /* A redirected payment still needs server confirmation. */ }
    unconfirmed()
  }

  function renderOrder(order, session) {
    const item = window.catalog.find(p => p.sw + '-' + p.slug === order.product)
    const row = document.createElement('article')
    const title = document.createElement('strong')
    title.textContent = item ? item.name + ' · ' + (window.categories?.find(c => c.id === item.sw)?.name || item.sw) : order.product
    const details = document.createElement('p')
    details.textContent = '₹' + order.amount + ' · ' + new Date(order.at).toLocaleDateString('en-IN')
    const message = document.createElement('p')
    row.append(title, details, message)
    list.append(row)
    if (!order.available) {
      message.textContent = 'ZIP file not yet available'
      return
    }
    const download = document.createElement('button')
    download.textContent = 'Download ZIP'
    row.append(download)
    download.onclick = async () => {
      download.disabled = true
      showLoading(message, 'Preparing download…')
      try {
        const blob = await request(session, {action:'download', orderId:order.orderId}, new AbortController().signal)
        if (session !== window.Clerk.session) return
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = order.product + '.zip'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 60000)
        message.textContent = ''
      } catch {
        message.textContent = 'Download unavailable. Please try again.'
      } finally {
        download.disabled = false
      }
    }
  }
  async function viewOrders() {
    success.close()
    const session = window.Clerk?.session
    if (!session) return
    owner = session.id
    showLoading(list, 'Loading orders…')
    orders.showModal()
    try {
      const data = await request(session, {action:'orders'}, new AbortController().signal)
      if (session !== window.Clerk.session || !orders.open) return
      list.textContent = data.orders.length ? '' : 'No purchases yet.'
      data.orders.forEach(order => renderOrder(order, session))
    } catch {
      list.textContent = 'Could not load your orders. Please try again.'
    }
  }
  document.getElementById('viewOrders').onclick = viewOrders
  document.getElementById('myOrders').onclick = viewOrders
  window.addEventListener('store-auth', () => {
    if (owner !== window.Clerk?.session?.id) {
      orders.close()
      success.close()
      list.replaceChildren()
    }
  })

  const review = document.getElementById('review')
  const input = document.getElementById('couponInput')
  const apply = document.getElementById('applyCoupon')
  const purchase = document.getElementById('purchaseButton')
  const feedback = document.getElementById('couponMessage')
  const rupees = value => '₹' + value.toLocaleString('en-IN')
  let reviewSession
  window.addEventListener('hashchange', () => {
    if (review.open && location.hash !== '#' + review.dataset.product) review.close()
  })
  window.addEventListener('store-auth', () => {
    if (reviewSession !== window.Clerk?.session) review.close()
  })
  window.reviewPurchase = (product, listing, includes) => {
    if (busy || review.open) return
    const session = reviewSession = window.Clerk.session
    review.dataset.product = product
    document.getElementById('reviewName').textContent = document.getElementById('dt').textContent
    document.getElementById('reviewImage').src = document.getElementById('di').src
    document.getElementById('reviewDetails').textContent = includes
    document.getElementById('listingPrice').textContent = rupees(listing)
    let pricing
    const controller = new AbortController()
    review.onclose = () => controller.abort()
    apply.disabled = purchase.disabled = input.disabled = false
    function display(result) {
      if (!result) review.querySelector(".confetti").replaceChildren()
      pricing = result
      input.readOnly = !!result
      input.value = result?.code || ''
      apply.textContent = result ? 'Remove' : 'Apply'
      feedback.classList.toggle('applied', !!result)
      feedback.textContent = result ? 'Coupon applied. You save ' + rupees(result.discount) + '.' : ''
      document.getElementById('reviewTotal').textContent = rupees(result?.amount ?? listing)
    }
    async function check() {
      const coupon = input.value.trim()
      if (!coupon) { feedback.textContent = 'Enter a coupon code to apply it.'; return }
      apply.disabled = purchase.disabled = input.disabled = true
      showLoading(feedback, 'Checking coupon…')
      try {
        const result = await request(session, {action:'quote', product, coupon}, controller.signal)
        if (controller.signal.aborted) return
        if (result.listing !== listing) throw Error('409')
        display(result)
        confetti(review, feedback)
      } catch (error) {
        if (controller.signal.aborted) return
        feedback.textContent = error.message === '422' ? 'This coupon is invalid, expired or unavailable for this product.' :
          error.message === '409' ? 'The price changed. Reload the store.' : 'Could not check the coupon. Try again.'
      } finally {
        if (!controller.signal.aborted) apply.disabled = purchase.disabled = input.disabled = false
      }
    }
    document.getElementById('couponForm').onsubmit = event => {
      event.preventDefault()
      if (pricing) display(null)
      else check()
    }
    input.oninput = () => { feedback.textContent = '' }
    purchase.onclick = () => {
      if (session !== window.Clerk.session) return review.close()
      if (!pricing && input.value.trim()) return check()
      review.close()
      openPayment(product, pricing?.amount ?? listing, pricing?.code || '', listing)
    }
    display(null)
    review.showModal()
  }

  async function openPayment(product, quote, coupon, listing) {
    if (busy) return
    busy = true
    toast.hidden = true
    const session = window.Clerk.session
    let orderId
    const button = document.querySelector('#dbuy .buy')
    button.setAttribute('aria-disabled','true')
    notice.textContent = ''
    try {
      const order = await withCountdown(false, async signal => {
        await Promise.all([loadSdk(), ready(signal)])
        if (location.hash !== '#' + product) return
        return request(session, {product, quote, coupon, listing}, signal)
      })
      if (location.hash !== '#' + product || session !== window.Clerk.session) return
      if (!order.paymentSessionId || !order.orderId) throw new Error('Missing session')
      orderId = order.orderId
      notice.textContent = ''
      const result = await window.Cashfree({mode:order.mode}).checkout({
        paymentSessionId:order.paymentSessionId, redirectTarget:'_modal'
      })
      if (result?.redirect) return
      const paid = await withCountdown(true, async signal => {
        for (let i = 0; i < 4; i++) {
          if (i) await wait(1800)
          const status = await request(session, {action:'status', orderId}, signal)
          if (status.paid === true) return true
          if (result?.error) break
        }
        return false
      })
      if (paid) {
        celebrate(session)
        return
      }
      unconfirmed()
    } catch (error) {
      if (orderId) return unconfirmed()
      notice.textContent = error.message === '422' ? 'Coupon no longer available. Review your purchase again.' :
        error.message === '409' ? 'The price changed. Reload the store to see the latest price.' :
        error.message === '401' ? 'Your session expired. Please sign in again.' :
        'Checkout is unavailable. Please try again later.'
    } finally {
      busy = false
      button.removeAttribute('aria-disabled')
    }
  }
})()
