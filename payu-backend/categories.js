const {randomBytes}=require('node:crypto')
const fs=require('node:fs')
const file=require('node:path').join(__dirname,'categories.json')
const local=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[]

async function create(store,seed,input){
  const current=store?await store.catalog(seed):{categories:local()}
  const categories=current.categories||[]
  const {name,description,image}=input||{}
  const valid=(text,max)=>typeof text==='string'&&text.trim()&&text.length<=max&&!/[<>]/.test(text)
  if(!valid(name,80)||!valid(description,240)||!require('./product-images').valid(image))
    return {error:'Enter a category name, description and valid image.'}
  if(categories.length>=200)return {error:'Category limit reached.'}
  const names=['Premiere Pro','DaVinci Resolve','Filmora',...categories.map(c=>c.name)]
  if(names.some(n=>n.toLowerCase()===name.trim().toLowerCase()))return {error:'This category already exists.'}
  const category={id:'cat'+randomBytes(6).toString('hex'),name:name.trim(),description:description.trim(),image}
  if(store){
    const db=store.db
    if(!await db.collection('productImages.files').findOne({filename:image}))return {error:'Upload the category image again.'}
    const result=await db.collection('catalog').updateOne({_id:'store',version:current.version},
      {$push:{categories:category},$inc:{version:1}})
    if(!result.matchedCount)return {error:'Catalog changed. Refresh and try again.'}
  }else{
    fs.writeFileSync(file+'.tmp',JSON.stringify([...categories,category],null,2))
    fs.renameSync(file+'.tmp',file)
  }
  return {category}
}
module.exports={create,local}
