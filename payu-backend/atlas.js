const {MongoClient,GridFSBucket}=require('mongodb')
const {randomBytes,createHash}=require('node:crypto')
const {Transform}=require('node:stream')
const {pipeline}=require('node:stream/promises')
const MAX_ZIP=512*1024*1024
const digest=value=>createHash('sha256').update(value).digest('hex')
let opening
async function connect(){
  if(!process.env.MONGODB_URI)throw Error('MONGODB_URI is required')
  const client=new MongoClient(process.env.MONGODB_URI,{maxPoolSize:6,serverSelectionTimeoutMS:8000})
  try{
    await client.connect()
    const db=client.db(process.env.MONGODB_DB||'kartik_store')
    const orders=db.collection('orders')
    const tickets=db.collection('uploadTickets')
    const products=db.collection('catalog')
    const files=db.collection('downloads')
    const bucket=new GridFSBucket(db,{bucketName:'zips'})
    await Promise.all([
      orders.createIndex({userId:1,at:-1}),orders.createIndex({product:1}),
      tickets.createIndex({expires:1},{expireAfterSeconds:0})
    ])
    async function catalog(seed){
      const existing=await products.findOne({_id:'store'})
      if(existing)return existing
      await products.updateOne({_id:'store'},{$setOnInsert:{items:seed,version:1}},{upsert:true})
      return products.findOne({_id:'store'})
    }
    async function save(version,items){
      const result=await products.updateOne({_id:'store',version},{$set:{items},$inc:{version:1}})
      return result.matchedCount===1
    }
    async function record({txnid,userId,product,amount,at}){
      await orders.updateOne({_id:txnid},{$setOnInsert:{txnid,userId,product,amount,at}},{upsert:true})
    }
    async function history(userId){
      const rows=await orders.find({userId}).sort({at:-1}).toArray()
      const ready=new Set(await files.distinct('_id',{_id:{$in:rows.map(row=>row.product)}}))
      return rows.map(({txnid,product,amount,at})=>({orderId:txnid,product,amount,at,available:ready.has(product)}))
    }
    async function report(){
      const [all,links]=await Promise.all([
        orders.find({},{projection:{_id:0,txnid:1,userId:1,product:1,amount:1,at:1}}).sort({at:-1}).toArray(),
        files.find({}).toArray()
      ])
      return {orders:all,files:Object.fromEntries(links.map(f=>[f._id,{size:f.size,updated:f.updated}])),skipped:0}
    }
    async function ticket(product){
      const value=randomBytes(32).toString('hex')
      await tickets.insertOne({_id:digest(value),product,expires:new Date(Date.now()+600000)})
      return value
    }
    async function remove(product){
      const previous=await files.findOneAndDelete({_id:product})
      if(previous)await bucket.delete(previous.fileId)
    }
    async function upload(token,stream,size){
      if(!Number.isSafeInteger(size)||size<22||size>MAX_ZIP)return false
      const grant=await tickets.findOneAndDelete({_id:digest(token),expires:{$gt:new Date()}})
      if(!grant)return false
      const product=grant.product
      let bytes=0,head=Buffer.alloc(0),tail=Buffer.alloc(0)
      const check=new Transform({
        transform(chunk,encoding,done){
          bytes+=chunk.length
          if(bytes>size)return done(Error('Size mismatch'))
          if(head.length<4)head=Buffer.concat([head,chunk]).subarray(0,4)
          tail=Buffer.concat([tail,chunk]).subarray(-65557)
          done(null,chunk)
        },
        flush(done){
          const valid=bytes===size && head.toString('hex')==='504b0304' && tail.includes(Buffer.from('504b0506','hex'))
          done(valid?null:Error('Invalid ZIP'))
        }
      })
      const target=bucket.openUploadStream(product+'.zip')
      try{
        await pipeline(stream,check,target)
      }catch(error){
        await target.abort().catch(()=>{})
        throw error
      }
      const doc=await products.findOne({_id:'store'})
      if(!doc?.items.some(p=>p.sw+'-'+p.slug===product)){
        await bucket.delete(target.id)
        return false
      }
      const old=await files.findOneAndUpdate({_id:product},{$set:{fileId:target.id,size,updated:new Date()}},{upsert:true})
      if(old)await bucket.delete(old.fileId)
      return true
    }
    return {client,db,catalog,save,record,history,report,ticket,upload,remove,
      async checksum(product){
        const file=await files.findOne({_id:product})
        if(!file)return null
        const hash=createHash('sha256')
        for await(const chunk of bucket.openDownloadStream(file.fileId))hash.update(chunk)
        return hash.digest('hex')
      },
      async download(userId,orderId){
        const order=await orders.findOne({_id:orderId,userId})
        const file=order&&await files.findOne({_id:order.product})
        return file&&{product:order.product,size:file.size,open:()=>bucket.openDownloadStream(file.fileId)}
      }}
  }catch(error){await client.close();throw error}
}
module.exports=()=>opening??=connect().catch(error=>{opening=null;throw error})
