const {randomBytes,createHash}=require('node:crypto')
const {pipeline}=require('node:stream/promises')
const fs=require('node:fs')
const path=require('node:path')
const {GridFSBucket}=require('mongodb')
const dir=path.join(__dirname,'../website/product-videos')
const bucket=db=>new GridFSBucket(db,{bucketName:'productVideos'})
const key=token=>'video:'+createHash('sha256').update(token).digest('hex')
async function ticket(db){
  const token=randomBytes(32).toString('hex')
  await db.collection('uploadTickets').insertOne({_id:key(token),expires:new Date(Date.now()+300000)})
  return {token}
}
async function consume(db,token){
  return (await db.collection('uploadTickets').deleteOne({_id:key(token),expires:{$gt:new Date()}})).deletedCount===1
}
async function upload(db,req,res){
  const size=Number(req.headers['content-length'])
  const ext=req.headers['content-type']==='video/mp4'?'mp4':req.headers['content-type']==='video/webm'?'webm':null
  if(!ext||!Number.isSafeInteger(size)||size<16||size>100*1024*1024)return res.writeHead(400).end('Choose MP4 or WebM up to 100 MB.')
  const video=randomBytes(24).toString('hex')+'.'+ext
  const file=path.join(dir,video)
  if(!db)await fs.promises.mkdir(dir,{recursive:true})
  const storage=db&&bucket(db)
  const dest=db?storage.openUploadStream(video):fs.createWriteStream(file,{flags:'wx'})
  async function* checked(){
    let header=Buffer.alloc(0),length=0
    for await(const chunk of req){
      length+=chunk.length
      if(length>size)throw Error('Invalid length')
      if(header.length<12){
        header=Buffer.concat([header,chunk.subarray(0,12-header.length)])
        if(header.length===12 && !(ext==='mp4'?header.toString('ascii',4,8)==='ftyp':header.readUInt32BE(0)===0x1a45dfa3))
          throw Error('Invalid format')
      }
      yield chunk
    }
    if(length!==size)throw Error('Incomplete video')
  }
  try{await pipeline(checked(),dest)}
  catch(error){
    if(db)await storage.delete(dest.id).catch(()=>{})
    else await fs.promises.unlink(file).catch(()=>{})
    console.error('Video upload failed',error.name)
    return res.writeHead(400).end('Video upload failed. Check the file and retry.')
  }
  res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({video}))
}
async function serve(db,name,req,res){
  if(!/^[a-f0-9]{48}\.(webm|mp4)$/.test(name))return res.writeHead(404).end()
  const file=path.join(dir,name)
  const storage=db&&bucket(db)
  const info=db?await storage.find({filename:name}).limit(1).next():await fs.promises.stat(file).catch(()=>null)
  if(!info)return res.writeHead(404).end()
  const size=db?info.length:info.size
  const headers={'Content-Type':'video/'+name.split('.')[1],'Accept-Ranges':'bytes',
    'Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'}
  let start=0,end=size-1
  const range=req.headers.range
  if(range){
    const match=/^bytes=(\d*)-(\d*)$/.exec(range)
    if(match){
      start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]))
      if(match[1]&&match[2])end=Math.min(end,Number(match[2]))
    }
    if(!match||start>end)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end()
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size
  }
  headers['Content-Length']=end-start+1
  res.writeHead(range?206:200,headers)
  if(req.method==='HEAD')return res.end()
  const stream=db?storage.openDownloadStream(info._id,{start,end:end+1}):fs.createReadStream(file,{start,end})
  res.on('close',()=>stream.destroy())
  stream.on('error',()=>res.destroy()).pipe(res)
}
module.exports={ticket,consume,upload,serve}
