const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {validDay}=require('./orders.cjs');
const {platforms}=require('./platforms.cjs');

const digest=text=>createHash('sha256').update(text).digest('hex');
const storeSlug=store=>store.replace(/[^\p{L}\p{N}-]/gu,'').slice(0,32);
const workbookSuffix=store=>'-'+storeSlug(store)+'-'+digest(store).slice(0,8)+'.xls';
const pathKey=dir=>process.platform==='win32'?dir.toLowerCase():dir;
const platformFolder=id=>platforms.find(p=>p.id===id).name;

class OrderFiles{
 constructor(userData){
  this.defaultDirectory=path.join(userData,'订单表');
  this.settingsFile=path.join(userData,'导出设置.json');
  this.directory=this.defaultDirectory;
  this.roots=[this.defaultDirectory];
  if(!fs.existsSync(this.settingsFile))return;
  try{
   const saved=JSON.parse(fs.readFileSync(this.settingsFile,'utf8'));
   if(typeof saved.directory==='string'&&path.isAbsolute(saved.directory))this.directory=path.resolve(saved.directory);
   if(Array.isArray(saved.previousDirectories)){
    this.roots.push(...saved.previousDirectories.filter(dir=>typeof dir==='string'&&path.isAbsolute(dir)).map(dir=>path.resolve(dir)));
   }
  }catch(e){
   if(!(e instanceof SyntaxError))throw e;
  }
 }
 settings(){return {directory:this.directory,defaultDirectory:this.defaultDirectory}}
 platformDirectory(platform){return path.join(this.directory,platformFolder(platform))}
 orderPath(platform,store,day){return path.join(this.platformDirectory(platform),day+workbookSuffix(store))}
 summaryDirectory(){return path.join(this.directory,'汇总')}
 summaryPath(branch,day){
  const stamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'}).format(new Date()).replace(' ','_').replace(/:/g,'-');
  return path.join(this.summaryDirectory(),day+'-'+(storeSlug(branch)||'门店')+'-外卖汇总-'+stamp+'-'+randomUUID().slice(0,6)+'.xls');
 }
 async setDirectory(directory){
  const target=await fsp.realpath(directory);
  const probe=path.join(target,'.delivery-monitor-write-'+randomUUID());
  await fsp.writeFile(probe,'',{flag:'wx'});
  await fsp.unlink(probe);
  const previous=[...new Map([this.directory,...this.roots].map(dir=>[pathKey(dir),dir])).values()].filter(dir=>pathKey(dir)!==pathKey(target));
  const temp=this.settingsFile+'.'+randomUUID()+'.tmp';
  try{
   await fsp.writeFile(temp,JSON.stringify({directory:target,previousDirectories:previous},null,2),{flag:'wx'});
   await fsp.rename(temp,this.settingsFile);
   this.directory=target;
   this.roots=previous;
  }finally{
   await fsp.rm(temp,{force:true});
  }
  return this.settings();
 }
 async list(storesByPlatform){
  const roots=[...new Map([this.directory,...this.roots].map(dir=>[pathKey(dir),dir])).values()];
  const latest=new Map();
  let unavailable=false;
  await Promise.all(roots.flatMap(root=>platforms.map(async ({id,name})=>{
   const stores=new Map(storesByPlatform[id].map(store=>[workbookSuffix(store),store]));
   if(!stores.size)return;
   const folders=id==='meituan'?[path.join(root,name),root]:[path.join(root,name)];
   for(const folder of folders){
    let entries;
    try{entries=await fsp.readdir(folder,{withFileTypes:true})}
    catch(e){if(e.code!=='ENOENT')unavailable=true;continue}
    for(const entry of entries){
     if(!entry.isFile())continue;
     const day=entry.name.slice(0,10),store=stores.get(entry.name.slice(10));
     if(!store||!validDay(day))continue;
     const file=path.join(folder,entry.name);
     const stat=await fsp.lstat(file).catch(()=>null);
     if(!stat?.isFile()||!stat.size)continue;
     const key=JSON.stringify([id,store,day]);
     const prior=latest.get(key);
     if(prior&&(prior.modified>stat.mtimeMs||prior.modified===stat.mtimeMs&&pathKey(prior.file)<pathKey(file)))continue;
     latest.set(key,{id:digest(JSON.stringify([file,stat.mtimeMs,stat.size])),platform:id,platformName:name,day,store,
      name:entry.name,file,modified:stat.mtimeMs,size:stat.size});
    }
   }
  })));
  return {files:[...latest.values()].sort((a,b)=>b.day.localeCompare(a.day)||b.modified-a.modified||a.platform.localeCompare(b.platform)),unavailable};
 }
}
module.exports={OrderFiles};
