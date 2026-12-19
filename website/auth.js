// Public Clerk Web key only. Never place a secret key in this file.
const publishableKey = 'pk_test_Y29uY3JldGUtc3VuYmVhbS0yOTE1LmNsZXJrLmFjY291bnRzLmRldiQ'

const signIn = document.getElementById('signIn')
const signUp = document.getElementById('signUp')
const userButton = document.getElementById('userButton')
const status = document.getElementById('authStatus')

function loadScript(src, key) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.crossOrigin = 'anonymous'
    if (key) script.dataset.clerkPublishableKey = key
    script.src = src
    script.onload = resolve
    script.onerror = reject
    document.head.appendChild(script)
  })
}

async function initialize() {
  if (!/^pk_(test|live)_/.test(publishableKey)) throw new Error('Missing Clerk publishable key')
  const host = atob(publishableKey.split('_')[2]).replace(/\$$/, '')
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error('Invalid Clerk domain')
  const base = 'https://' + host + '/npm/@clerk/'
  await Promise.all([
    loadScript(base + 'ui@1/dist/ui.browser.js'),
    loadScript(base + 'clerk-js@6/dist/clerk.browser.js', publishableKey)
  ])
  const clerk = window.Clerk
  await clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } })
  clerk.addListener(({ user }) => {
    document.getElementById('myOrders').hidden = !user
    signIn.hidden = signUp.hidden = Boolean(user)
    if (user && userButton.hidden) {
      userButton.hidden = false
      clerk.mountUserButton(userButton)
    } else if (!user && !userButton.hidden) {
      clerk.unmountUserButton(userButton)
      userButton.hidden = true
    }
    status.hidden = true
    if (window.storeAuthReady && !onAccountPage) notifyStore()
  })
  return clerk
}

const mode = new URLSearchParams(location.search).get('account')
const signup = mode === 'sign-up'
const onAccountPage = signup || mode === 'sign-in'
const key = new URLSearchParams(location.search).get('next')
const product = window.catalog.find(p => p.visible && p.sw + '-' + p.slug === key)
const suffix = product ? '&next=' + encodeURIComponent(key) : ''
const returnUrl = location.origin + '/' + (product ? '#pay-' + key : '')
const signInUrl = '/?account=sign-in' + suffix
const signUpUrl = '/?account=sign-up' + suffix

signIn.onclick = () => location.assign(signInUrl)
signUp.onclick = () => location.assign(signUpUrl)

if (onAccountPage) {
  document.title = (signup ? 'Sign up' : 'Sign in') + ' · Kartik'
  document.getElementById('authBrand').prepend(document.querySelector('#home .brand img').cloneNode())
  document.getElementById('authHeading').textContent = signup ? 'Create your account' : 'Welcome back'
  document.getElementById('authHint').textContent = product ?
    (signup ? 'Sign up' : 'Sign in') + ' to continue your purchase.' :
    'Access digital products for your next edit.'
  if (product) {
    document.getElementById('authBack').href = '/#' + key
    const summary = document.getElementById('authProduct')
    const software = document.querySelector('.pc[data-k="' + product.sw + '"]')
    summary.querySelector('img').src = software.querySelector('img').src
    summary.querySelector('strong').textContent = product.name
    summary.querySelector('p').textContent = software.querySelector('h3').textContent +
      (product.cash ? ' · ₹' + product.price : '')
    summary.hidden = false
  }
}

function notifyStore() {
  window.storeAuthReady = true
  window.dispatchEvent(new Event('store-auth'))
}

try {
  const clerk = await initialize()
  notifyStore()
  if (onAccountPage) {
    if (clerk.session) location.replace(returnUrl)
    else {
      const options = {
        routing: 'hash', signInUrl, signUpUrl,
        forceRedirectUrl: returnUrl,
        signInForceRedirectUrl: returnUrl, signUpForceRedirectUrl: returnUrl,
        appearance: {
          variables: { colorPrimary: '#ae4300', borderRadius: '14px', fontFamily: 'Outfit, sans-serif' },
          elements: { rootBox: { width: '100%' }, cardBox: { width: '100%' } }
        }
      }
      const widget = document.getElementById('authWidget')
      if (signup) clerk.mountSignUp(widget, options)
      else clerk.mountSignIn(widget, options)
    }
  }
} catch (error) {
  console.error('Clerk initialization failed', error)
  status.textContent = 'Could not load your account. Check your connection and reload.'
  status.hidden = false
  notifyStore()
}
