module.exports = covers => function validate(items,categories=[]){
  if(!Array.isArray(items)||items.length>500) throw Error('Maximum 500 products.');
  const ids=new Set();
  for(const p of items){
    if(categories.some(c=>c.id===p.sw&&c.deleted)||
      (!['premiere-pro','davinci-resolve','filmora'].includes(p.sw)&&!categories.some(c=>c.id===p.sw)) ||
      typeof p.slug!=='string'||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)||p.slug.length>60||
      (p.video!==undefined&&(typeof p.video!=='string'||!/^[a-f0-9]{48}\.(mp4|webm)$/.test(p.video)))||
      (p.image!==undefined&&(typeof p.image!=='string'||!/^[a-f0-9]{64}\.(png|webp)$/.test(p.image)))||
      !Number.isInteger(p.art)||!covers[p.art]||typeof p.cash!=='boolean'||typeof p.visible!=='boolean')
      throw Error('Check the category and product media.');
    for(const field of ['name','summary','includes','details']){
      if(typeof p[field]!=='string'||!p[field].trim()||/[<>]/.test(p[field])||p[field].length>1500)
        throw Error('Fill all text fields without angle brackets.');
    }
    for(const [field,label] of [['price','Selling price'],['original','Listing price']]){
      if(!Number.isSafeInteger(p[field])||p[field]<1||p[field]>1000000)
        throw Error(label+' must be a whole number from 1 to 1,000,000.');
    }
    const id=p.sw+'-'+p.slug;
    if(ids.has(id))throw Error('Product link already exists.');
    ids.add(id);
  }
}
