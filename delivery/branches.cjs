const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {validShop}=require('./orders.cjs');
const {platforms}=require('./platforms.cjs');
class Branches{
 constructor(file,originalShop=''){
  this.file=file;
  this.data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{
   selected:'default',branches:[{id:'default',name:originalShop||'默认门店',shops:originalShop?{meituan:originalShop}:{}}]
  };
  const legacy=!Object.hasOwn(this.data,'brands')&&Array.isArray(this.data.branches)&&this.data.branches.every(b=>!b.brandId);
  if(legacy){this.data.brands=[{id:'default-brand',name:'默认品牌'}];this.data.branches=this.data.branches.map(b=>({...b,brandId:'default-brand'}))}
  const brands=this.data.brands;
  const {branches,selected}=this.data;
  if(!Array.isArray(brands)||!brands.length||new Set(brands.map(b=>b.id)).size!==brands.length||brands.some(b=>!validShop(b.name)||!(b.id==='default-brand'||/^[a-f0-9-]{36}$/.test(b.id)))||!Array.isArray(branches)||!branches.length||!branches.some(b=>b.id===selected)||new Set(branches.map(b=>b.id)).size!==branches.length||
   branches.some(b=>!brands.some(brand=>brand.id===b.brandId))||
   branches.some(b=>!validShop(b.name)||!(b.id==='default'||/^[a-f0-9-]{36}$/.test(b.id))||!b.shops||platforms.some(p=>b.shops[p.id]!==undefined&&!validShop(b.shops[p.id])))){
   throw Error('门店配置无法读取，请保留「门店配置.json」并联系维护人员。');
  }
  if(legacy)this.save(this.data);
 }
 snapshot(){return structuredClone(this.data)}
 current(){return this.data.branches.find(b=>b.id===this.data.selected)}
 checkName(name,id=''){
  if(!validShop(name))throw Error('请填写 1–120 字的门店名称。');
  const clean=name.trim();
  if(this.data.branches.some(b=>b.id!==id&&b.name===clean))throw Error('已有同名门店，请选择已有门店或使用不同名称。');
  return clean;
 }
 save(next){
  fs.mkdirSync(path.dirname(this.file),{recursive:true});
  const temp=this.file+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(temp,JSON.stringify(next,null,2),{flag:'wx'});fs.renameSync(temp,this.file);this.data=next}
  finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
 }
 brand(id){const brand=this.data.brands.find(b=>b.id===id);if(!brand)throw Error('请选择已有品牌。');return brand}
 addBrand(name){
  if(!validShop(name))throw Error('请填写 1–120 字的品牌名称。');
  const clean=name.trim();if(this.data.brands.some(b=>b.name===clean))throw Error('已有同名品牌。');
  const brand={id:randomUUID(),name:clean};this.save({...this.snapshot(),brands:[...this.data.brands,brand]});return brand;
 }
 setBrand(id,brandId){
  this.brand(brandId);const next=this.snapshot(),branch=next.branches.find(b=>b.id===id);if(!branch)throw Error('请选择已有门店。');branch.brandId=brandId;this.save(next);
 }
 add(name,brandId=this.current().brandId){
  this.brand(brandId);
  const branch={id:randomUUID(),name:this.checkName(name),brandId,shops:{}};
  this.save({...this.snapshot(),selected:branch.id,branches:[...this.data.branches,branch]});
 }
 select(id){
  if(!this.data.branches.some(b=>b.id===id))throw Error('请选择已有门店。');
  this.save({...this.snapshot(),selected:id});
 }
 rename(id,name){
  const clean=this.checkName(name,id),next=this.snapshot(),branch=next.branches.find(b=>b.id===id);
  if(!branch)throw Error('请选择已有门店。');
  branch.name=clean;this.save(next);
 }
 bindShop(platform,name){
  if(!platforms.some(p=>p.id===platform)||!validShop(name))throw Error('门店信息无效。');
  const current=this.current(),existing=current.shops[platform];
  const normalized=s=>s.normalize('NFKC').replace(/[\s·•]/g,'');
  if(existing&&normalized(existing)!==normalized(name))throw Error('当前门店已关联「'+existing+'」，请切换到对应门店后采集。');
  if(this.data.branches.some(b=>b.id!==current.id&&b.shops[platform]&&normalized(b.shops[platform])===normalized(name))){
   throw Error('这个平台分店已关联到其他本地门店，请切换到对应门店后采集。');
  }
  if(!existing){const next=this.snapshot();next.branches.find(b=>b.id===next.selected).shops[platform]=name;this.save(next)}
  return existing||name;
 }
 partition(platform){
  if(!platforms.some(p=>p.id===platform))throw Error('平台无效。');
  return this.data.selected==='default'?'persist:delivery-monitor-'+platform:'persist:delivery-monitor-'+this.data.selected+'-'+platform;
 }
 home(platform){
  const p=platforms.find(p=>p.id===platform);if(!p)throw Error('平台无效。');
  return this.current().id==='default'?p.home:p.accountHome||p.home;
 }
}
module.exports={Branches};
