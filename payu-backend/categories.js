const {randomBytes}=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const file=path.join(__dirname,'categories.json')
const local=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[]
const defaults={'premiere-pro':'Premiere Pro','davinci-resolve':'DaVinci Resolve','filmora':'Filmora'}
const conflict={error:'Catalog changed. Refresh and try again.'}

async function change(store,seed,input,operation){
  const current=store?await store.catalog(seed):{categories:local(),items:seed}
  const categories=current.categories||[]
  const {name,description,image,before}=input||{}
  const adding=operation==='create'
  const id=adding?'cat'+randomBytes(6).toString('hex'):input?.id
  const builtin=typeof id==='string'&&Object.hasOwn(defaults,id)
  const previous=categories.find(c=>c.id===id)
  if(!adding){
    if((!previous&&!builtin)||previous?.deleted)return conflict
    if((previous||before)&&(!previous||!before||['name','description','image'].some(k=>previous[k]!==before[k])))return conflict
  }
  let category
  if(operation==='delete'){
    if(current.items.some(p=>p.sw===id))return {error:'Move or remove all products in this category first, including hidden products.'}
    // Keep a marker so the storefront does not recreate its original static card.
    if(builtin)category={id,deleted:true}
  }else{
    const valid=(text,max)=>typeof text==='string'&&text.trim()&&text.length<=max&&!/[<>]/.test(text)
    if(!valid(name,80)||!valid(description,240)||(!(builtin&&!image)&&!require('./product-images').valid(image)))
      return {error:'Enter a category name, description and valid image.'}
    const names=new Map(Object.entries(defaults))
    for(const c of categories)c.deleted?names.delete(c.id):names.set(c.id,c.name)
    if(adding&&names.size>=203)return {error:'Category limit reached.'}
    names.delete(id)
    if([...names.values()].some(n=>n.toLowerCase()===name.trim().toLowerCase()))return {error:'This category already exists.'}
    category={id,name:name.trim(),description:description.trim()}
    if(image){
      const exists=store?await store.db.collection('productImages.files').findOne({filename:image}):
        fs.existsSync(path.join(__dirname,'../website/product-images',image))
      if(!exists)return {error:'Upload the category image again.'}
      category.image=image
    }
  }
  const next=categories.slice()
  if(!previous)next.push(category)
  else if(category)next[next.indexOf(previous)]=category
  else next.splice(next.indexOf(previous),1)
  if(store){
    const result=await store.db.collection('catalog').updateOne({_id:'store',version:current.version},
      {$set:{categories:next},$inc:{version:1}})
    if(!result.matchedCount)return conflict
  }else{
    fs.writeFileSync(file+'.tmp',JSON.stringify(next,null,2))
    fs.renameSync(file+'.tmp',file)
  }
  return {category,categories:next}
}
const create=(store,seed,input)=>change(store,seed,input,'create')
module.exports={create,change,local}
