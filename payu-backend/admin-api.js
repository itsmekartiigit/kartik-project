const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const atlas=require('./atlas')
const validate=require('./validate')([true,true,true,true])
const seed=require('./catalog.json')
const key=p=>p.sw+'-'+p.slug
const expected=Buffer.from(process.env.STORE_API_DIGEST||fs.readFileSync(path.join(__dirname,'admin-token.sha256'),'utf8').trim(),'hex')

module.exports=async function admin(req,res,send){
  const match=/^Bearer ([A-Za-z0-9_-]{48})$/.exec(req.headers.authorization||'')
  if(!match||!crypto.timingSafeEqual(expected,crypto.createHash('sha256').update(match[1]).digest()))return send(403,'Forbidden')
  if(req.method!=='POST'||req.headers['content-type']!=='application/json')return send(400,'Invalid request')
  let raw=''
  req.setEncoding('utf8')
  for await(const chunk of req){
    raw+=chunk
    if(raw.length>6000000)return send(413,'Request too large')
  }
  let input
  try{input=JSON.parse(raw)}catch{return send(400,'Invalid JSON')}
  const {action,id,items,version}=input
  const json=data=>send(200,JSON.stringify(data),'application/json')
  if(action==='diagnostics'){
    try{
      const storage=await atlas()
      await storage.db.command({ping:1})
      return json({connected:true,revision:process.env.RENDER_GIT_COMMIT?.slice(0,12)})
    }catch(error){
      const causes=[error,...Array.from(error.reason?.servers?.values?.()||[],s=>s.error)].filter(Boolean)
      const checks=causes.map(e=>{
        const message=e.message||''
        if(e.code===18||/authentication failed|bad auth/i.test(message))return 'authentication'
        if(e.code===13)return 'database permissions'
        if(/ENOTFOUND|querySrv|EAI_AGAIN|ECONNREFUSED.*DNS/i.test(message))return 'DNS'
        if(/certificate|TLS|SSL/i.test(message))return 'TLS handshake'
        if(/timed out|timeout|ECONNRESET|closed|IP whitelist|IP access/i.test(message))return 'network access'
        return e.name
      })
      return json({connected:false,checks:[...new Set(checks)]})
    }
  }
  const db=await atlas()
  if(action==='videoTicket')return json(await require('./videos').ticket(db.db))
  if(action==='image'){
    const images=require('./product-images')
    const file=images.decode(input.data)
    if(!file)return send(400,'Invalid image')
    await images.store(db.db,file)
    return json({image:file.image})
  }
  if(action==='report')return json(await db.report())
  if(action==='createCategory')return json(await require('./categories').create(db,seed,input.category))
  if(action==='updateCategory'||action==='deleteCategory')
    return json(await require('./categories').change(db,seed,input.category,action==='deleteCategory'?'delete':'update'))
  const current=await db.catalog(seed)
  if(action==='coupons')return json(await require('./coupons').read(db.db))
  if(action==='saveCoupons')return json({status:await require('./coupons').save(db.db,version,input.coupons,current.items)})
  if(action==='catalog')return json(current)
  if(action==='save'){
    try{validate(items,current.categories)}catch{return send(400,'Check the catalog fields')}
    if(!Number.isSafeInteger(version)||version!==current.version)return send(409,'Catalog changed')
    const {files,orders}=await db.report()
    if(current.items.some(p=>(files[key(p)]||orders.some(o=>o.product===key(p)))&&!items.some(n=>key(n)===key(p))))return send(409,'Product linked to orders or files')
    return json({saved:await db.save(version,items)})
  }
  if(typeof id!=='string'||!current.items.some(item=>key(item)===id))return send(404,'Unknown product')
  if(action==='ticket')return json({token:await db.ticket(id)})
  if(action==='remove'){await db.remove(id);return json({removed:true})}
  if(action==='checksum'){
    const checksum=await db.checksum(id)
    return json({checksum})
  }
  return send(400,'Unknown action')
}
