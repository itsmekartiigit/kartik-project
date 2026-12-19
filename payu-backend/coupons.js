const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname,'coupons.json')
const empty = {version:0, coupons:[]}

function validate(coupons, products, previous) {
  if (!Array.isArray(coupons) || coupons.length > 500) return false
  const seen = new Set()
  return coupons.every(c => {
    if (!c || typeof c.code !== 'string' || !/^[A-Z0-9_-]{1,32}$/.test(c.code) || seen.has(c.code)) return false
    seen.add(c.code)
    if (typeof c.active !== 'boolean' || !['fixed','percent'].includes(c.type)) return false
    if (!Number.isSafeInteger(c.value) || c.value < 1 || c.value > (c.type === 'percent' ? 99 : 1000000)) return false
    if (c.product !== '' && !products.some(p => p.cash && p.sw+'-'+p.slug === c.product) &&
        !previous.some(p => p.code === c.code && p.product === c.product)) return false
    if (c.expires !== '') {
      if (typeof c.expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.expires)) return false
      const time = Date.parse(c.expires)
      if (!Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== c.expires) return false
    }
    return true
  })
}

async function read(db) {
  if (!db) return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : empty
  return await db.collection('coupons').findOne({_id:'store'},{projection:{_id:0}}) || empty
}

async function save(db, version, coupons, products) {
  if (!Number.isSafeInteger(version) || version < 0 || !validate(coupons,products,(await read(db)).coupons)) return 400
  const next = {version:version+1,coupons}
  if (db) {
    try {
      const result = await db.collection('coupons').updateOne({_id:'store',version},{$set:next},{upsert:version===0})
      return result.matchedCount || result.upsertedCount ? 200 : 409
    } catch (error) {
      if (error.code === 11000) return 409
      throw error
    }
  }
  const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : empty
  if (version !== current.version) return 409
  fs.writeFileSync(file+'.tmp',JSON.stringify(next))
  fs.renameSync(file+'.tmp',file)
  return 200
}

async function quote(db,item,rawCode) {
  const listing = item.original
  if (!Number.isSafeInteger(listing) || listing < 1) throw Error('Invalid listing price')
  const code = (rawCode || '').trim().toUpperCase()
  if (!code) return {listing,discount:0,amount:listing,code:''}
  const rule = (await read(db)).coupons.find(c=>c.code===code)
  if (!rule?.active || (rule.product && rule.product!==item.sw+'-'+item.slug)) return null
  if (rule.expires && Date.now()>Date.parse(rule.expires+'T23:59:59.999+05:30')) return null
  const discount = rule.type==='percent' ? Math.round(listing*rule.value/100) : rule.value
  if (!Number.isSafeInteger(discount) || discount<1 || discount>=listing) return null
  return {listing,discount,amount:listing-discount,code}
}
module.exports={read,save,quote}
