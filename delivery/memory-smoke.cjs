const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{app}=require('electron');
const {dayCN}=require('./orders.cjs');

async function run({win,qa,handle,views,checkBrowserResources}){
 const wait=async fn=>{
  for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}
  throw Error('等待网页或采集状态超时');
 };
 const platforms=['meituan','taobao','jd'];
 const defaultBranch=(await handle('state',{})).branches.selected;
 const js=code=>win.webContents.executeJavaScript(code);
 let peak=0;
 const loaded=id=>views.get(id)&&!views.get(id).loading&&views.get(id).domReady;
 async function open(id){
  await handle('platform',{id});
  await wait(()=>loaded(id));
  peak=Math.max(peak,views.size);
  const wc=views.get(id).view.webContents;
  assert.equal(wc.getBackgroundThrottling(),true);
  assert(views.size<=3);
  return wc;
 }
 const cookie={name:'qa_memory_login',expirationDate:Math.floor(Date.now()/1000)+86400};
 for(let i=0;i<7;i++){
  if(i){const old=[...views.values()].map(t=>t.view.webContents);await handle('branches:add',{name:'资源测试门店 '+i});assert(old.every(w=>w.isDestroyed()))}
  for(const id of platforms){
   const wc=await open(id),url=new URL(wc.getURL()).origin;
   assert.equal((await wc.session.cookies.get({url,name:cookie.name})).length,0);
   await wc.session.cookies.set({...cookie,url,value:String(i)});
  }
 }
 assert.equal(peak,3);
 await handle('branches:select',{id:defaultBranch});
 await wait(()=>js("!!document.querySelector('[data-platform=meituan]')"));
 async function select(id){
  const selector='[data-platform='+id+']';
  await js('document.querySelector('+JSON.stringify(selector)+').click()');
  await wait(()=>js('document.querySelector('+JSON.stringify(selector)+').getAttribute("aria-current")==="page"'));
  await wait(()=>loaded(id)&&views.get(id).view.getVisible());
  return views.get(id);
 }
 const retained=new Map();
 for(const id of platforms){
  const tab=await select(id),contents=tab.view.webContents,origin=new URL(contents.getURL()).origin;
  assert.equal((await contents.session.cookies.get({url:origin,name:cookie.name}))[0].value,'0');
  await contents.mainFrame.executeJavaScript(`{
   const filter=document.createElement('input');
   filter.id='qa-merchant-filter';
   filter.value=${JSON.stringify(id)};
   void document.body.appendChild(filter);
  }`);
  retained.set(id,{contents,url:contents.getURL(),revision:tab.revision});
 }
 await js("document.getElementById('costs').click()");
 await wait(()=>[...views.values()].every(tab=>!tab.view.getVisible()));
 checkBrowserResources(Date.now()+15*60_000,[]);
 assert.equal(views.size,3,'leaving the browser area must preserve all three pages');
 await Promise.all([...retained].map(async ([id,{contents}])=>{
  const value=await contents.mainFrame.executeJavaScript("new Promise(resolve=>setTimeout(()=>resolve(document.getElementById('qa-merchant-filter')?.value),150))");
  assert.equal(value,id,'a hidden merchant page can continue running its timers');
 }));
 for(const id of [...platforms,'meituan']){
  const tab=await select(id),original=retained.get(id);
  assert.equal(tab.view.webContents,original.contents,'sidebar switching must reuse the loaded page');
  assert.equal(tab.revision,original.revision,'sidebar switching must not navigate');
  assert.equal(tab.view.webContents.getURL(),original.url);
  assert.equal(await tab.view.webContents.mainFrame.executeJavaScript("document.getElementById('qa-merchant-filter')?.value"),id);
 }
 const wc=retained.get('meituan').contents,origin=new URL(wc.getURL()).origin;
 const taobao=views.get('taobao'),reportUrl='https://d-wgo.mmstat.com/qa-report';
 const report={
  url:reportUrl,resourceType:'xhr',initiatorOrigin:'https://melody.shop.ele.me',error:'net::ERR_CONNECTION_CLOSED'
 };
 for(let i=0;i<24;i++)taobao.reporting.noteFailure(report);
 const blocked=await taobao.view.webContents.mainFrame.executeJavaScript(`fetch(${JSON.stringify(reportUrl)},{mode:'no-cors'}).then(()=>false,()=>true)`);
 assert.equal(blocked,true);
 assert.equal((await handle('browser:diagnostic',{})).taobaoReporting.blocked,1);
 for(let i=0;i<59;i++)assert(taobao.reporting.shouldBlock(report));
 checkBrowserResources(Date.now(),[]);
 await wait(()=>taobao.backgroundPause?.paused);
 assert.equal(views.size,3,'an abnormal background page is paused without being discarded');
 assert((await handle('browser:diagnostic',{})).taobaoReporting.backgroundPaused);
 await select('taobao');
 assert.equal(views.get('taobao'),taobao);
 assert.equal(taobao.revision,retained.get('taobao').revision);
 assert.equal(taobao.backgroundPause,null);
 assert.equal(await taobao.view.webContents.mainFrame.executeJavaScript("document.getElementById('qa-merchant-filter')?.value"),'taobao');
 await select('meituan');
 const store='演示餐厅(示例门店)',day=dayCN(),scope={platform:'meituan',store,day};
 await wait(()=>wc.mainFrame.executeJavaScript("document.body.innerText.includes('订单编号')"));
 await handle('orders:start',{...scope,confirmed:true});
 await wait(async()=>((await handle('orders:state',scope)).watch.status==='watching'));
 assert.equal(wc.getBackgroundThrottling(),true);
 await handle('bounds',{visible:false});
 const normal=await handle('browser:diagnostic',{});
 assert(normal.processes.some(p=>p.role==='merchant'&&p.workingMB>0));
 const merchantMetrics=(mb)=>[{pid:wc.getOSProcessId(),type:'Tab',memory:{workingSetSize:mb*1024,privateBytes:mb*1024}}];
 const sampleTime=Date.now();
 checkBrowserResources(sampleTime,merchantMetrics(1700));
 assert.equal(views.size,3,'a brief increase does not interrupt collection');
 checkBrowserResources(sampleTime+21000,merchantMetrics(1700));
 await wait(()=>wc.isDestroyed());
 assert.equal(views.size,2);
 for(const id of ['taobao','jd'])assert.equal(views.get(id).view.webContents,retained.get(id).contents);
 const after=await handle('orders:state',scope),diagnostic=await handle('browser:diagnostic',{});
 assert.equal(after.summary.total,3);
 assert.equal(after.watch.status,'paused');
 assert.match(after.watch.message,/内存过高/);
 assert.equal(diagnostic.lastMemoryRelease.peakRendererMB,1700);
 assert.equal(diagnostic.liveMerchantPages,2);
 await wait(()=>js("!document.getElementById('parked-page').hidden&&document.getElementById('parked-message').textContent.includes('内存过高')&&document.getElementById('start-orders').disabled"));
 await js("document.getElementById('reopen-page').click()");
 await wait(()=>loaded('meituan'));
 const reopened=views.get('meituan').view.webContents;
 assert.equal((await reopened.session.cookies.get({url:origin,name:cookie.name}))[0].value,'0');
 assert.equal(views.size,3);
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({
  ok:true,version:app.getVersion(),stores:7,storePlatformCombinations:21,peakLiveMerchantPages:peak,
  pagesRetainedAfterIdle:3,backgroundThrottling:true,noNavigationOnSwitch:true,taobaoReportingBackoff:true,taobaoResumedWithoutReload:true,
  memoryGuardPaused:true,keptOrders:after.summary.total,loginRetained:true
 },null,2));
 win.close();
}
module.exports={run};
