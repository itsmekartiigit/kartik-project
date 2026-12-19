// Public Clerk Web key only. Never place a secret key in this file.
const publishableKey = 'pk_test_Y29uY3JldGUtc3VuYmVhbS0yOTE1LmNsZXJrLmFjY291bnRzLmRldiQ'

const signIn = document.getElementById('signIn')
const signUp = document.getElementById('signUp')
const userButton = document.getElementById('userButton')
const status = document.getElementById('authStatus')
const toggle = document.getElementById('profileToggle')
const menu = document.getElementById('profileMenu')
const signOut = document.getElementById('signOut')
const profileError = document.getElementById('profileError')

function setMenu(open) {
  menu.hidden = !open
  toggle.setAttribute('aria-expanded', String(open))
  profileError.textContent = ''
}
toggle.onclick = () => setMenu(menu.hidden)
document.addEventListener('click', event => {
  if (!menu.hidden && !userButton.contains(event.target)) setMenu(false)
})
userButton.addEventListener('focusout', event => {
  if (event.relatedTarget && !userButton.contains(event.relatedTarget)) setMenu(false)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !menu.hidden) {
    setMenu(false)
    toggle.focus()
  }
})
window.addEventListener('hashchange', () => setMenu(false))
document.getElementById('myOrders').addEventListener('click', () => {
  toggle.focus()
  setMenu(false)
}, true)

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
  document.getElementById('profileDetails').onclick = () => {
    toggle.focus()
    setMenu(false)
    clerk.openUserProfile()
  }
  signOut.onclick = async () => {
    signOut.disabled = true
    signOut.lastChild.textContent = 'Signing out…'
    try {
      await clerk.signOut({ redirectUrl: location.origin + '/' })
    } catch {
      profileError.textContent = 'Could not sign out. Please try again.'
    } finally {
      signOut.disabled = false
      signOut.lastChild.textContent = 'Sign out'
    }
  }
  clerk.addListener(({ user }) => {
    signIn.hidden = signUp.hidden = Boolean(user)
    userButton.hidden = !user
    if (!user) setMenu(false)
    document.getElementById('profileName').textContent = user ? user.fullName || user.username || 'My account' : ''
    document.getElementById('profileEmail').textContent = user?.primaryEmailAddress?.emailAddress || ''
    status.hidden = true
    if (window.storeAuthReady && !onAccountPage) notifyStore()
  })
  return clerk
}

const mode = new URLSearchParams(location.search).get('account')
const signup = mode === 'sign-up'
const onAccountPage = signup || mode === 'sign-in'
const key = new URLSearchParams(location.search).get('next')
if (onAccountPage && key) {
  try {
    const response = await fetch('/store-products', {cache:'no-store', signal:AbortSignal.timeout(12000)})
    const fresh = response.ok && await response.json()
    if (Array.isArray(fresh)) window.catalog = fresh
  } catch { /* Checkout validates the selected product and price again. */ }
}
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
      (product.cash ? ' · Pay ₹' + product.original : '')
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
