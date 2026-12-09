const {WebContentsView}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {loginPage,loginPages,loginScript,validCredentials}=require('./login-memory.cjs');

const popupFile=path.join(__dirname,'login-popup.html');
const popupURL=pathToFileURL(popupFile).href;
const attemptLifetime=180000;
const merchantRoutes={
 meituan:{origin:'https://waimaie.meituan.com',path:/^(?:\/$|\/new_fe\/business(?:_gw)?(?:\/|$))/},
 taobao:{origin:'https://melody.shop.ele.me',path:/^\/app(?:\/|$)/},
 jd:{origin:'https://store.jddj.com',path:/^(?:\/$|\/plus(?:\/|$))/}
};

function merchantDestination(platform,href){
 try{
  const {origin,pathname,hash}=new URL(href),route=merchantRoutes[platform];
  return origin===route.origin&&route.path.test(pathname)&&!/(?:login|verify|risk_handler|signin)/i.test(pathname+hash.split('?')[0]);
 }catch{return false}
}

function recognizedWorkspace(href){
 if(location.href!==href||document.readyState==='loading')return false;
 if([...document.querySelectorAll('input[type="password"]')].some(e=>e.checkVisibility()))return false;
 const text=document.body?.innerText.slice(0,9000)||'';
 return /商家|工作台|店铺|门店/.test(text)&&(/订单|经营|商品管理|财务管理/.test(text)||/营业中|已打烊|单店账号/.test(text));
}

class LoginAssistant{
 constructor({win,ipc,memory,source,context,onSaved}){
  Object.assign(this,{win,memory,source,context,onSaved});
  this.serial=0;
  ipc.handle('delivery:merchant-login-pages',event=>{
   const tab=source(event.sender);
   return tab&&event.senderFrame===event.sender.mainFrame?loginPages(tab.platform.id):[];
  });
  ipc.on('delivery:merchant-login',(event,message)=>this.receive(event,message));
  ipc.handle('delivery:login-popup-action',(event,{token,action,id}={})=>{
   if(event.sender!==this.panel?.webContents||event.senderFrame?.url!==popupURL)return false;
   return this.choose(token,action,id);
  });
  win.webContents.on('before-mouse-event',(_e,input)=>{
   if(input.type==='mouseDown')this.dismissChoices();
  });
  win.on('blur',()=>this.dismissChoices());
 }

 register(session){
  const id='delivery-monitor-merchant-login';
  if(!session.getPreloadScripts().some(script=>script.id===id)){
   session.registerPreloadScript({id,type:'frame',filePath:path.join(__dirname,'merchant-login-preload.cjs')});
  }
 }

 receive(event,message){
  const scope=this.context(),tab=scope?.tab,contents=tab?.view.webContents;
  if(!tab||contents!==event.sender||event.senderFrame!==contents.mainFrame||!contents.getURL())return;
  const page=loginPage(tab.platform.id,contents.getURL());
  if(!page||message?.href!==page.href||event.senderFrame.url!==page.href)return;
  if(message.type==='form-ready'){void this.fillDefault(tab);return}
  if(message.type==='submit'&&validCredentials(message)){
   this.reset();
   this.attempt={scope,page,credentials:{account:message.account.trim(),password:message.password}};
   this.expire=setTimeout(()=>this.reset(),attemptLifetime);
   this.expire.unref();
   return;
  }
  if(message.type==='dismiss'){this.dismissChoices();return}
  if(message.type!=='choices')return;
  const {left,top,width,height}=message.anchor||{};
  if(![left,top,width,height].every(v=>Number.isFinite(v)&&Math.abs(v)<16000)||width<=0||height<=0)return;
  try{
   const accounts=this.memory.choices(tab.partition,page.origin);
   if(accounts.length)void this.show({type:'choices',scope,page,accounts,anchor:{left,top,width,height},keyboard:message.keyboard===true});
  }catch{}
 }

 async fillDefault(tab){
  const scope=this.context();
  if(!tab||scope?.tab!==tab||!tab.domReady||tab.defaultLoginRevision===tab.revision)return;
  const contents=tab.view.webContents,page=loginPage(tab.platform.id,contents.getURL());
  if(!page)return;
  const revision=tab.revision;
  tab.defaultLoginRevision=revision;
  try{
   const credentials=this.memory.load(tab.partition,page.origin);
   for(let wait=0;wait<12;wait++){
    if(this.context()?.tab!==tab||tab.revision!==revision||contents.isDestroyed()||contents.getURL()!==page.href)break;
    const result=await contents.executeJavaScriptInIsolatedWorld(1002,[{code:loginScript(page,'default',credentials)}]);
    if(result!==null)return;
    await new Promise(resolve=>setTimeout(resolve,350));
   }
   if(tab.defaultLoginRevision===revision)tab.defaultLoginRevision=null;
  }catch{}
 }

 async verifyDestination(tab){
  const attempt=this.attempt,scope=this.context();
  if(!attempt||scope?.tab!==tab||attempt.scope.tab!==tab||attempt.scope.branchId!==scope.branchId||!tab.domReady)return;
  const contents=tab.view.webContents,href=contents.getURL();
  if(!merchantDestination(tab.platform.id,href)||attempt.checking===href)return;
  attempt.checking=href;
  // Let a merchant landing page finish rendering, including SPA navigation after login.
  try{
   for(let wait=0;wait<16;wait++){
    if(this.attempt!==attempt||this.context()?.tab!==tab||contents.isDestroyed()||contents.getURL()!==href)return;
    if(await contents.executeJavaScriptInIsolatedWorld(1002,[{code:`(${recognizedWorkspace})(${JSON.stringify(href)})`}])){
     if(this.attempt!==attempt||this.context()?.tab!==tab||contents.getURL()!==href)return;
     const {page,credentials}=attempt;
     const accounts=this.memory.records(tab.partition).filter(r=>r.origin===page.origin);
     const existing=accounts.find(r=>r.account===credentials.account);
     this.attempt=null;
     if(existing?.password===credentials.password){
      if(existing!==accounts[0])this.memory.save(tab.partition,page.origin,credentials);
      this.reset();return;
     }
     void this.show({type:'save',scope,page,href,credentials,updating:!!existing});
     return;
    }
    await new Promise(resolve=>setTimeout(resolve,600));
   }
  }catch{if(this.attempt===attempt)this.reset()}
  finally{attempt.checking=null}
 }

 async show(card){
  const previous=this.current;
  this.current={...card,token:++this.serial};
  const shown=this.current;
  if(previous?.type==='save'&&card.type!=='save')clearTimeout(this.expire);
  if(!this.panel){
   this.panel=new WebContentsView({webPreferences:{partition:'delivery-monitor-login-popup',preload:path.join(__dirname,'login-popup-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
   this.panel.setVisible(false);
   this.panel.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   this.panel.webContents.on('will-navigate',event=>event.preventDefault());
   this.loaded=this.panel.webContents.loadFile(popupFile);
  }
  try{
   await this.loaded;
   if(this.current!==shown||!this.sameScope(shown))return;
   this.win.contentView.addChildView(this.panel);
   this.layout();
   const {platform}=shown.scope.tab;
   this.panel.webContents.send('delivery:login-popup-state',{
    token:shown.token,type:shown.type,platform:platform.name,branch:shown.scope.branchName,
    ...(shown.type==='choices'?{accounts:shown.accounts,keyboard:shown.keyboard}:{account:shown.credentials.account,updating:shown.updating})
   });
   this.panel.setVisible(true);
   if(shown.keyboard)this.panel.webContents.focus();
  }catch{if(this.current===shown)this.reset()}
 }

 sameScope(card){
  const scope=this.context();
  return !!scope&&scope.tab===card.scope.tab&&scope.branchId===card.scope.branchId;
 }

 layout(){
  if(this.attempt&&!this.sameScope(this.attempt))this.reset();
  void this.fillDefault(this.context()?.tab);
  const card=this.current;
  if(!card||!this.panel)return;
  if(!this.sameScope(card)){this.reset();return}
  const {x,y,width,height}=card.scope.tab.view.getBounds();
  const right=x+width,bottom=y+height;
  const zoom=card.scope.tab.view.webContents.getZoomFactor();
  const anchor=card.anchor;
  const panelWidth=Math.min(width-16,anchor?Math.max(280,Math.min(400,Math.round(anchor.width*zoom))):344);
  const panelHeight=Math.min(height-16,anchor?Math.min(254,68+card.accounts.length*39):211);
  const left=anchor?Math.min(right-panelWidth-8,Math.max(x+8,Math.round(x+anchor.left*zoom))):right-panelWidth-18;
  const below=anchor?Math.round(y+(anchor.top+anchor.height)*zoom)+5:y+18;
  const top=!anchor||below+panelHeight<=bottom-8?Math.min(below,bottom-panelHeight-8):Math.max(y+8,Math.round(y+anchor.top*zoom)-panelHeight-5);
  this.panel.setBounds({x:left,y:top,width:panelWidth,height:panelHeight});
 }

 async choose(token,action,id){
  const card=this.current;
  if(!card||card.token!==token||!this.sameScope(card))return false;
  if(action==='dismiss'){this.dismiss();return true}
  const {tab}=card.scope,contents=tab.view.webContents;
  try{
   if(card.type==='save'&&action==='save'&&contents.getURL()===card.href){
    this.memory.save(tab.partition,card.page.origin,card.credentials);
    this.onSaved();
    this.dismiss();
    return true;
   }
   if(card.type==='choices'&&action==='fill'&&card.accounts.some(account=>account.id===id)&&contents.getURL()===card.page.href){
    const credentials=this.memory.load(tab.partition,card.page.origin,id);
    const filled=await contents.executeJavaScriptInIsolatedWorld(1002,[{code:loginScript(card.page,'fill',credentials)}]).catch(()=>false);
    if(this.current!==card||!this.sameScope(card))return false;
    if(!filled)throw Error('登录表单已变化，请重新点击账号框。');
    this.dismiss();contents.focus();
    return true;
   }
  }catch(e){
   if(this.current===card)this.panel.webContents.send('delivery:login-popup-error',e.message);
  }
  return false;
 }

 dismissChoices(){if(this.current?.type==='choices')this.dismiss()}

 dismiss(){
  if(this.current?.type==='save'){clearTimeout(this.expire);this.expire=null}
  this.current=null;
  if(this.panel&&!this.panel.webContents.isDestroyed())this.panel.setVisible(false);
 }

 reset(){
  clearTimeout(this.expire);this.expire=null;
  this.attempt=null;
  this.dismiss();
 }

 destroy(){
  this.reset();
  if(this.panel&&!this.panel.webContents.isDestroyed())this.panel.webContents.close();
 }
}

module.exports={LoginAssistant};
