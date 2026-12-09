const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {matchLoginPage,framesForLogin,loginFields}=require('./merchant-login-preload.cjs');

// Limit filling to the actual merchant login routes, including Meituan's same-origin login frame.
const pages={
 meituan:[
  {origin:'https://waimaie.meituan.com',route:'/new_fe/login_gw',account:'#login',password:'#password'},
  {origin:'https://epassport.meituan.com',route:'/account/login',frameRoute:'/account/unitivelogin',account:'#login',password:'#password'}
 ],
 taobao:[{origin:'https://melody.shop.ele.me',route:'/login',account:'#username_login_username',password:'#username_login_password'}],
 jd:[{origin:'https://store.jddj.com',route:'/base/login',account:'input[name="loginName"]',password:'input[name="password"]',submit:'#accountLogin'}]
};

const loginPages=platform=>Object.hasOwn(pages,platform)?pages[platform]:[];
const loginPage=(platform,raw)=>matchLoginPage(loginPages(platform),raw);

function editLoginForm(page,mode,credentials){
 const fields=loginFields(page);
 if(!fields)return null;
 const {account,password,doc}=fields;
 if(mode==='ready')return !!(account.value.trim()&&password.value);
 if(mode==='read')return {account:account.value,password:password.value};
 if(mode==='default'&&(password.value||account.value.trim()&&account.value.trim()!==credentials.account))return false;
 if(mode!=='fill'&&mode!=='default')return null;
 const view=doc.defaultView,write=Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype,'value').set;
 for(const [input,value] of [[account,credentials.account],[password,credentials.password]]){
  if(!input.isConnected)return false;
  write.call(input,value);
  input.dispatchEvent(new view.Event('input',{bubbles:true}));
  input.dispatchEvent(new view.Event('change',{bubbles:true}));
 }
 return account.isConnected&&password.isConnected&&account.value===credentials.account&&password.value===credentials.password;
}

const loginScript=(page,mode,credentials=null)=>`(()=>{${framesForLogin}\n${loginFields}\nreturn (${editLoginForm})(${JSON.stringify(page)},${JSON.stringify(mode)},${JSON.stringify(credentials)})})()`;

function validCredentials(record){
 return typeof record?.account==='string'&&!!record.account.trim()&&record.account.length<=256&&typeof record.password==='string'&&!!record.password&&record.password.length<=1024;
}

class LoginMemory{
 constructor(directory,encryption){
  this.directory=directory;
  this.encryption=encryption;
 }
 file(partition){
  if(!/^persist:delivery-monitor-(?:[a-z0-9-]{1,80}-)?(?:meituan|taobao|jd)$/.test(partition))throw Error('门店登录配置无效。');
  return path.join(this.directory,partition.slice('persist:'.length)+'.bin');
 }
 has(partition){return fs.existsSync(this.file(partition))}
 checkEncryption(){
  if(!this.encryption.isEncryptionAvailable()||(process.platform==='linux'&&this.encryption.getSelectedStorageBackend()==='basic_text')){
   throw Error('系统加密服务不可用。请直接在平台网页登录。');
  }
 }
 records(partition){
  const file=this.file(partition);
  if(!fs.existsSync(file))return [];
  this.checkEncryption();
  let saved;
  try{saved=JSON.parse(this.encryption.decryptString(fs.readFileSync(file)))}
  catch{throw Error('本机无法读取此平台已保存的账号。')}
  if(saved?.partition!==partition)throw Error('此门店的账号记录无效。');
  const records=saved.version===2?saved.records:[{id:'legacy',origin:saved.origin,account:saved.account,password:saved.password}];
  if(!Array.isArray(records)||records.some(r=>!validCredentials(r)||typeof r.origin!=='string'||typeof r.id!=='string'))throw Error('此门店的账号记录无效。');
  return records;
 }
 write(partition,records){
  const file=this.file(partition),temporary=file+'.'+randomUUID()+'.tmp';
  this.checkEncryption();
  try{
   const encrypted=this.encryption.encryptString(JSON.stringify({version:2,partition,records}));
   fs.mkdirSync(this.directory,{recursive:true,mode:0o700});
   fs.writeFileSync(temporary,encrypted,{flag:'wx',mode:0o600,flush:true});
   fs.renameSync(temporary,file);
  }catch{
   try{fs.unlinkSync(temporary)}catch{}
   throw Error('保存账号失败，请检查本机加密服务和磁盘空间。');
  }
 }
 save(partition,origin,credentials){
  if(!validCredentials(credentials))throw Error('请填写有效的账号和密码后再保存。');
  const account=credentials.account.trim(),records=this.records(partition);
  const previous=records.find(r=>r.origin===origin&&r.account===account);
  this.write(partition,[{id:previous?.id||randomUUID(),origin,account,password:credentials.password},...records.filter(r=>r!==previous)]);
 }
 choices(partition,origin){
  return this.records(partition).filter(r=>!origin||r.origin===origin).map(({id,account})=>({id,account}));
 }
 load(partition,origin,id){
  const records=this.records(partition);
  const saved=records.find(r=>r.origin===origin&&(!id||r.id===id));
  if(!saved)throw Error(records.length?'请在原来的登录网址使用这组已保存账号。':'此门店还没有记住该平台的账号。');
  return {account:saved.account,password:saved.password};
 }
 forget(partition,id){
  if(id){
   const records=this.records(partition),remaining=records.filter(r=>r.id!==id);
   if(remaining.length===records.length)return;
   if(remaining.length){this.write(partition,remaining);return}
  }
  try{fs.unlinkSync(this.file(partition))}catch(e){if(e.code!=='ENOENT')throw Error('移除账号失败，请检查本机数据目录权限。')}
 }
}

module.exports={LoginMemory,loginPage,loginPages,loginScript,validCredentials};
