const issuer = process.env.CLERK_ISSUER || 'https://concrete-sunbeam-2915.clerk.accounts.dev'
let keys

async function verifySession(token, storefront) {
  if (!token) return null
  const { createRemoteJWKSet, jwtVerify, errors } = await import('jose')
  keys ||= createRemoteJWKSet(new URL('/.well-known/jwks.json', issuer))
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer, algorithms: ['RS256'],
      requiredClaims: ['sub', 'sid', 'exp', 'nbf', 'azp']
    })
    if (payload.azp !== new URL(storefront).origin || payload.sts === 'pending' ||
        !payload.sid || !payload.sub) return null
    return payload.sub
  } catch (error) {
    if (error instanceof errors.JOSEError) return null
    throw error
  }
}

module.exports = verifySession
