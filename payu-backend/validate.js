module.exports = covers => function validate(items){
  if(!Array.isArray(items)||items.length>500) throw Error('Maximum 500 products.');
  const ids=new Set();
  for(const p of items){
    if(!['premiere-pro','davinci-resolve','filmora'].includes(p.sw) ||
      typeof p.slug!=='string'||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)||p.slug.length>60||
      (p.image!==undefined&&(typeof p.image!=='string'||!/^[a-f0-9]{64}\.(png|webp)$/.test(p.image)))||
      !Number.isInteger(p.art)||!covers[p.art]||typeof p.cash!=='boolean'||typeof p.visible!=='boolean')
      throw Error('Check the software and product image.');
    for(const field of ['name','summary','includes','details']){
      if(typeof p[field]!=='string'||!p[field].trim()||/[<>]/.test(p[field])||p[field].length>1500)
        throw Error('Fill all text fields without angle brackets.');
    }
    if(![p.price,p.original].every(n=>Number.isSafeInteger(n)&&n>0&&n<=1000000)||p.original<p.price)
      throw Error('Enter positive whole prices. List price must be at least the selling price.');
    const id=p.sw+'-'+p.slug;
    if(ids.has(id))throw Error('Product link already exists.');
    ids.add(id);
  }
}
