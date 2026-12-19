const {createHash}=require('node:crypto')
const {GridFSBucket}=require('mongodb')
const {Readable}=require('node:stream')
const {pipeline}=require('node:stream/promises')
const formats={webp:'image/webp',png:'image/png'}
const valid=name=>typeof name==='string' && /^[a-f0-9]{64}\.(webp|png)$/.test(name)
function decode(data){
  if(typeof data!=='string'||data.length>2800000)return null
  const match=/^data:image\/(webp|png);base64,([a-zA-Z0-9+/]+=*)$/.exec(data)
  if(!match)return null
  const bytes=Buffer.from(match[2],'base64')
  const ext=match[1]
  if(bytes.length<24)return null
  if(ext==='webp' && (bytes.toString('latin1',0,4)!=='RIFF'||bytes.toString('latin1',8,12)!=='WEBP'))return null
  if(ext==='png' && bytes.toString('hex',0,8)!=='89504e470d0a1a0a')return null
  const image=createHash('sha256').update(bytes).digest('hex')+'.'+ext
  return {image,bytes}
}
async function store(db,{image,bytes}){
  const bucket=new GridFSBucket(db,{bucketName:'productImages'})
  if(await bucket.find({filename:image}).limit(1).next())return
  await pipeline(Readable.from([bytes]),bucket.openUploadStream(image))
}
async function serve(db,image,res){
  if(!valid(image))return res.writeHead(404).end()
  const bucket=new GridFSBucket(db,{bucketName:'productImages'})
  const file=await bucket.find({filename:image}).limit(1).next()
  if(!file)return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':formats[image.split('.')[1]],'Content-Length':file.length,
    'X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=31536000, immutable'})
  const stream=bucket.openDownloadStream(file._id)
  res.on('close',()=>stream.destroy())
  stream.on('error',()=>res.destroy()).pipe(res)
}
module.exports={decode,valid,store,serve,formats}
