const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {app,safeStorage,nativeImage}=require('electron');

const urls={meituan:'https://waimaie.meituan.com/new_fe/login_gw#/login',taobao:'https://melody.shop.ele.me/login',jd:'https://store.jddj.com/base/login'};
const names={meituan:['id="login"','id="password"'],taobao:['id="username_login_username"','id="username_login_password"'],jd:['name="loginName"','name="password"']};
const platformNames={meituan:'美团外卖',taobao:'淘宝闪购',jd:'京东外卖'};
const workspace={meituan:'https://waimaie.meituan.com/new_fe/business_gw',taobao:'https://melody.shop.ele.me/app/workbench',jd:'https://store.jddj.com/plus/home'};
const fields=cred=>`(()=>{const inputs=[...document.querySelectorAll('input')];[inputs[0].value,inputs[1].value]=${JSON.stringify(cred)};window.filled=0})()`;
const styles=`<style>
 :root{font-family:"Microsoft YaHei UI","Microsoft YaHei","Noto Sans SC",sans-serif;color:#222334;background:#f4f5fa}body{margin:0;font-size:15px}
 header{background:white;border-bottom:1px solid #e0e1ea;padding:19px 28px;display:flex;align-items:center;gap:14px}header strong{font-size:20px}
 header span{color:#6b6b81}main{max-width:430px;margin:82px auto;padding:27px 32px;background:white;border:1px solid #e0e1ea;border-radius:12px}h1{font-size:25px;margin:0 0 22px}label{display:block;margin:14px 0}input{display:block;width:100%;box-sizing:border-box;font:inherit;margin-top:7px;padding:10px 12px;border:1px solid #c7c9d8;border-radius:5px}input:focus{outline:2px solid #8c74dd}button{font:inherit;background:#6348ba;color:white;border:0;border-radius:5px;padding:10px 24px;cursor:pointer}p{line-height:1.65}.warning{color:#c13c54}
 </style>`;
const fixture=(platform,external=false)=>`<!doctype html><html lang="zh-CN"><meta charset="utf-8">${styles}<header><strong>${platformNames[platform]}</strong><span>账号登录演示</span></header><main><h1>商家账号登录</h1><form ${external?'action="https://outside.invalid/"':''}>
 <label>账号 <input type="text" ${names[platform][0]} placeholder="点击账号输入框"></label><label>密码 <input type="password" ${names[platform][1]} placeholder="输入密码"></label>
 <button ${platform==='jd'?'id="accountLogin" type="button"':'type="submit"'}>登录</button></form><p class="warning" id="denied" hidden>账号或密码错误</p></main><script>
 window.filled=0;window.submitted=false;
 const login=e=>{e.preventDefault();window.submitted=true;
  if(document.querySelector('input[type=password]').value==='wrong-fixture-password'){document.querySelector('#denied').hidden=false;return}
  location.assign(${JSON.stringify(workspace[platform])});
 };
 document.querySelector('form').addEventListener('submit',login);
 document.querySelector('#accountLogin')?.addEventListener('click',login);
 document.querySelector('form').addEventListener('input',()=>window.filled++);
 </script></html>`;

function response(platform,raw){
 const {origin,pathname,search}=new URL(raw);
 const common={'Content-Type':'text/html; charset=utf-8'};
 if(origin==='https://epassport.meituan.com'&&pathname==='/account/login')return new Response('<iframe src="/account/unitivelogin" width="640" height="400"></iframe>',{headers:common});
 if(origin==='https://epassport.meituan.com'&&pathname==='/account/unitivelogin')return new Response(fixture(platform),{headers:common});
 if(pathname===new URL(urls[platform]).pathname||pathname==='/fixtures/reset-password')return new Response(fixture(platform,search.includes('external')), {headers:common});
 return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">${styles}<header><strong>${platformNames[platform]}</strong><span>商家工作台演示</span></header><main><h1>已登录演示门店</h1><p>订单管理　商品管理　门店设置</p></main></html>`,{headers:common});
}

async function capture(win,merchant,panel,filename){
 const [width,height]=win.getContentSize();
 const captureView=async(wc,label)=>{
  await wc.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  return wc.capturePage(undefined,{stayHidden:true}).catch(e=>{throw Error(label+' 截图失败 '+e.message)});
 };
 const base=(await captureView(win.webContents,'主窗口')).resize({width,height});
 const bitmap=base.toBitmap();
 for(const view of [merchant,panel]){
  const box=view.getBounds();
  const image=(await captureView(view.webContents,view===panel?'账号弹窗':'商家网页')).resize({width:box.width,height:box.height});
  assert(!image.isEmpty(),'captured both real rendered views');
  const pixels=image.toBitmap();
  for(let row=0;row<box.height;row++)pixels.copy(bitmap,4*((box.y+row)*width+box.x),4*row*box.width,4*(row+1)*box.width);
 }
 fs.writeFileSync(filename,nativeImage.createFromBitmap(bitmap,{width,height}).toPNG());
}

async function run({win,qa,handle,views,loginAssistant,loginScreenshots}){
 win.setContentSize(1180,760);
 if(loginScreenshots)win.showInactive();
 const js=source=>win.webContents.executeJavaScript(source);
 const wait=async(fn,label)=>{
  for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,60))}
  throw Error('账号记忆验收等待超时 '+label);
 };
 const state=()=>handle('state',{}),ids=Object.keys(urls),restart=process.env.DELIVERY_LOGIN_QA_PHASE==='verify';
 const list=()=>handle('login:list',{});
 const open=async (id,url=urls[id])=>{
  await js(`document.querySelector('[data-platform="${id}"]').click()`);
  await wait(()=>js(`document.querySelector('[data-platform="${id}"]').getAttribute('aria-current')==='page'`),id);
  await handle('navigate',{url});
  await wait(async()=>{const b=(await state()).browser;return b.id===id&&views.get(id)?.view.webContents.getURL()===new URL(url).href&&!b.loading},'登录页');
  const wc=views.get(id).view.webContents;
  wc.setBackgroundThrottling(false);
  return wc;
 };
 const credentials=(id,branch='default')=>[id==='meituan'&&branch==='default'?'运营账号（演示）':'demo-'+id+'-'+branch,'fixture-pass-'+id+'-'+branch+'-123!'];
 const cookie=(wc,id)=>wc.session.cookies.get({url:urls[id],name:'delivery_fixture_login'});
 const filled=(wc,expected)=>wc.executeJavaScript(`(()=>{const inputs=document.querySelectorAll('input');return inputs[0].value===${JSON.stringify(expected[0])}&&inputs[1].value===${JSON.stringify(expected[1])}&&window.filled>=2&&!window.submitted})()`);
 const click=async(wc,selector)=>{
  const position=await wc.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const zoom=wc.getZoomFactor(),point={x:Math.round(position.x*zoom),y:Math.round(position.y*zoom)};
  wc.sendInputEvent({type:'mouseMove',...point});
  wc.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
  wc.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
 };
 const popup=async type=>{
  await wait(()=>loginAssistant.current?.type===type&&loginAssistant.panel?.getVisible(),'浏览器式弹窗 '+type);
  const contents=loginAssistant.panel.webContents;
  contents.setBackgroundThrottling(false);
  await wait(()=>contents.executeJavaScript(`document.getElementById(${JSON.stringify(type==='save'?'save-box':'choices')}).hidden===false`),'弹窗内容');
  return contents;
 };
 const remembered=async id=>(await list()).find(row=>row.id===id).accounts;
 await wait(()=>js("document.querySelectorAll('[data-platform]').length===3"),'平台列表');
 if(loginScreenshots&&await js("document.getElementById('sidebar-pin').getAttribute('aria-pressed')!=='true'")){
  await js("document.getElementById('sidebar-toggle').click();document.getElementById('sidebar-pin').click()");
 }
 if(!restart){
  const memoryDir=path.join(app.getPath('userData'),'本机登录记忆');
  fs.mkdirSync(memoryDir,{recursive:true});
  const legacy={partition:'persist:delivery-monitor-meituan',origin:'https://waimaie.meituan.com',account:'店长账号（演示）',password:'legacy-fixture-only'};
  fs.writeFileSync(path.join(memoryDir,'delivery-monitor-meituan.bin'),safeStorage.encryptString(JSON.stringify(legacy)));
  assert.equal((await remembered('meituan'))[0].account,legacy.account);
  for(const id of ids){
   let wc=await open(id);
   const creds=credentials(id),before=(await remembered(id)).length;
   assert(await js("document.getElementById('start-orders').disabled && !document.getElementById('login-tools').hidden"));
   if(id==='meituan'){
    await wait(()=>filled(wc,[legacy.account,legacy.password]),'升级后自动填入旧账号');
    await wc.executeJavaScript(fields(['','']));
   }
   await assert.rejects(()=>handle('login:save',{platform:id,branchId:'default'}),/填写账号和密码/);
   if(id==='meituan'){
    await wc.executeJavaScript(fields(creds));
    await wc.executeJavaScript("document.querySelector('button').click()");
    await wait(()=>wc.getURL()===workspace[id],'程序触发登录按钮');
    assert.equal(loginAssistant.attempt,null,'an untrusted click must not capture a password');
    assert.equal(loginAssistant.current,null);
    wc=await open(id);
    await wc.executeJavaScript(fields([creds[0],'wrong-fixture-password']));
    await click(wc,'button');
    await wait(()=>wc.executeJavaScript("!document.getElementById('denied').hidden"),'拒绝登录');
    assert.equal(loginAssistant.current,null,'a failed login must not show a save prompt');
    assert.equal((await remembered(id)).length,before);
   }
   await wc.executeJavaScript(fields(creds));
   await click(wc,'button');
   const prompt=await popup('save');
   assert.equal((await remembered(id)).length,before,'explicit consent is required');
   assert.equal(await prompt.executeJavaScript("document.getElementById('account').textContent"),creds[0]);
   if(loginScreenshots&&id==='meituan')await capture(win,views.get(id).view,loginAssistant.panel,path.join(qa,'save-password.png'));
   await prompt.executeJavaScript("document.getElementById('save').click()");
   await wait(async()=>(await remembered(id)).length===before+1,'账号已保存');
   const ciphertext=fs.readFileSync(path.join(app.getPath('userData'),'本机登录记忆',`delivery-monitor-${id}.bin`));
   assert(!creds.some(value=>ciphertext.includes(Buffer.from(value))));
   wc=await open(id);
   await wait(()=>filled(wc,creds),'按门店和平台自动填入');
   await click(wc,'input[type=text]');
   const choices=await popup('choices');
   assert.equal(await choices.executeJavaScript("document.querySelectorAll('.choice').length"),before+1);
   if(loginScreenshots&&id==='meituan')await capture(win,views.get(id).view,loginAssistant.panel,path.join(qa,'choose-account.png'));
   await choices.executeJavaScript("document.querySelector('.choice').click()");
   await wait(()=>!loginAssistant.panel.getVisible(),'填入后关闭列表');
   assert(await filled(wc,creds));
   await wc.session.cookies.set({url:urls[id],name:'delivery_fixture_login',value:id,path:'/',secure:true,expirationDate:Date.now()/1000+7200});
   await wc.executeJavaScript("localStorage.setItem('fixture_current_shop','original')");
   assert.equal((await cookie(wc,id)).length,1);
  }
  await wait(async()=>!!(await handle('browser:diagnostic',{})).sessionCheckpoint?.savedAt,'自动保存浏览器状态');
  // Never fill a form submitting to a different origin, or a password form on a different route.
  await open('jd',urls.jd+'?external=1');
  await assert.rejects(()=>handle('login:fill',{platform:'jd',branchId:'default'}),/账号密码登录/);
  const wrongPage=await open('jd','https://store.jddj.com/fixtures/reset-password');
  await click(wrongPage,'input[type=text]');
  assert(!loginAssistant.panel.getVisible());
  await assert.rejects(()=>handle('login:fill',{platform:'jd',branchId:'default'}),/官方账号密码登录页/);
  await assert.rejects(()=>handle('login:fill',{platform:'meituan',branchId:'default'}),/官方账号密码登录页/);

  const second=(await handle('branches:add',{name:'测试分店'})).selected;
  assert((await list()).every(row=>!row.saved));
  const secondLogin=await open('meituan'),secondAccount=credentials('meituan','second-shop');
  assert.equal(await secondLogin.executeJavaScript("document.querySelector('input[type=password]').value"),'');
  await click(secondLogin,'input[type=text]');
  assert(!loginAssistant.panel.getVisible());
  await secondLogin.executeJavaScript(fields(secondAccount));
  await click(secondLogin,'button');
  const secondPrompt=await popup('save');
  await secondPrompt.executeJavaScript("document.getElementById('save').click()");
  await wait(async()=>(await remembered('meituan'))[0]?.account===secondAccount[0],'分店账号已保存');
  const backToSecond=await open('meituan');
  await wait(()=>filled(backToSecond,secondAccount),'分店自动填入自己的账号');
  const secondPage=await open('meituan','https://epassport.meituan.com/account/login');
  await wait(async()=>secondPage.mainFrame.framesInSubtree.length===2,'官方登录子页面');
  const subframe=()=>secondPage.mainFrame.framesInSubtree[1];
  await wait(()=>subframe().executeJavaScript("!!document.querySelector('input')").catch(()=>false),'子页面表单');
  assert.equal((await cookie(secondPage,'meituan')).length,0);
  await assert.rejects(()=>handle('login:fill',{platform:'meituan',branchId:second}),/原来的登录网址/);
  await subframe().executeJavaScript(fields(credentials('meituan','other')));
  assert(await handle('login:save',{platform:'meituan',branchId:second}));
  await handle('branches:select',{id:'default'});
  const original=await open('meituan');
  await wait(()=>filled(original,credentials('meituan')),'切回原门店填入原门店账号');
  assert((await list()).every(row=>row.saved));
 }else{
  assert.equal((await state()).branches.selected,'default');
  assert((await list()).every(row=>row.saved));
  for(const id of ids){
   const wc=await open(id);
   assert.equal((await cookie(wc,id))[0]?.value,id);
   assert.equal(await wc.executeJavaScript("localStorage.getItem('fixture_current_shop')"),'original');
   await wait(()=>filled(wc,credentials(id)),'重启后按门店和平台自动填入');
   await click(wc,id==='jd'?'input[type=password]':'input[type=text]');
   const choices=await popup('choices');
   assert.equal(await choices.executeJavaScript("document.querySelectorAll('.choice').length"),id==='meituan'?2:1);
   await choices.executeJavaScript("document.querySelector('.choice').click()");
   await wait(()=>!loginAssistant.panel.getVisible(),'重启后填入账号');
   assert(await filled(wc,credentials(id)));
  }
  await js("document.getElementById('branches').click()");
  await wait(()=>js("!!document.querySelector('[data-forget-login=taobao]')"),'账号管理');
  await js("document.querySelector('[data-forget-login=taobao]').click()");
  await wait(async()=>!(await list()).find(row=>row.id==='taobao').saved,'账号移除');
  assert.equal((await cookie(views.get('taobao').view.webContents,'taobao')).length,1);
  await wait(()=>js("document.querySelectorAll('[data-forget-login=meituan]').length===2"),'两组美团账号');
  await js("document.querySelector('[data-forget-login=meituan]').click()");
  await wait(async()=>(await remembered('meituan')).length===1,'逐个移除美团账号');
  assert.equal((await remembered('meituan'))[0].id,'legacy');
 }
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,phase:restart?'verify':'prepare',platforms:ids}));
 win.close();
}

module.exports={response,run};
