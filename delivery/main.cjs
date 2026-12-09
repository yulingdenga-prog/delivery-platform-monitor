const {app,BrowserWindow,WebContentsView,session,ipcMain,dialog,net,shell,safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),{Worker}=require('node:worker_threads');
const {platforms,safeUrl}=require('./platforms.cjs');
const {Orders,validDay,validShop,dayCN}=require('./orders.cjs'),{OrderWatch}=require('./order-watch.cjs'),{domScript}=require('./order-dom.cjs');
const {taobaoScript}=require('./taobao-dom.cjs');
const {jdScript}=require('./jd-dom.cjs');
const {Branches}=require('./branches.cjs');
const {OrderFiles}=require('./order-files.cjs');
const {PlatformBatch}=require('./platform-batch.cjs'),{prepareScript}=require('./batch-prepare.cjs');
const {allowedNavigation,allowedStorage,compatibleUserAgent,reportingFilter,isTaobaoReporting,taobaoReportingBackoff}=require('./browser-policy.cjs');
const {reportingScript}=require('./taobao-performance.cjs');
const {LoginMemory,loginPage,loginScript}=require('./login-memory.cjs');
const {LoginAssistant}=require('./login-assistant.cjs');
const {SessionCheckpoints}=require('./session-checkpoints.cjs');
const qa=process.argv.includes('--delivery-smoke')&&process.env.DELIVERY_SMOKE_DIR;
const loginQA=qa&&process.env.DELIVERY_LOGIN_QA==='1';
app.setName('外卖平台监控');
const portableData=path.join(path.dirname(app.getPath('exe')),'DeliveryPlatformMonitor-data');
app.setPath('userData',qa?path.join(qa,'isolated-user'):fs.existsSync(portableData)?portableData:path.join(app.getPath('appData'),'DeliveryPlatformMonitor'));
// The merchant views use normal web requests, not WebRTC peer-to-peer discovery.
app.on('web-contents-created',(_event,contents)=>{
 contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
});
let win,active=null,bounds=null,closing=false,closeReady=false;
let merchantPointerSource=null;
let orderDb,branches,orderFiles,loginMemory,loginAssistant,branchSwitch=false,watch=null,watchStarting=false,watchStatus={status:'idle'},orderCache=null;
const sessionCheckpoints=new SessionCheckpoints();
let parkedReason='',resourceTimer,lastMemoryRelease=null;
let batchJob=null;
const batchRunning=()=>!!batchJob&&!batchJob.settled;
const highMemoryMs=20000;
const orderAdapters={meituan:domScript,taobao:taobaoScript,jd:jdScript};
const orderPlatform=p=>Object.hasOwn(orderAdapters,p)?p:'meituan';
const platformName=p=>p==='meituan'?'美团':platforms.find(item=>item.id===p).name;
const jdVerification=url=>url.startsWith('https://cfe.m.jd.com/privatedomain/risk_handler/');
const jdVerificationMessage='京东要求安全验证。请回京东网页完成验证，重新进入「全部订单」后再开始采集。已保存的订单会保留。';
const loginMessage='平台要求重新登录。请在该平台登录当前门店后继续采集。';
function requiresLogin(platform,raw){
 if(loginPage(platform,raw))return true;
 const url=safeUrl(raw,platforms.find(p=>p.id===platform));
 return !!url&&(/^(?:login|passport|epassport)\./.test(url.hostname)||/\/login(?:\/|$)/.test(url.pathname));
}
const dirty=new Map(),markDirty=scope=>dirty.set(JSON.stringify([orderPlatform(scope.platform),scope.store,scope.day]),scope);
const platformDbNames={meituan:'美团订单.sqlite3',taobao:'淘宝订单.sqlite3',jd:'京东订单.sqlite3'};
const orderFile=(platform='meituan')=>path.join(app.getPath('userData'),platformDbNames[platform]);
const externalOrderDbs=new Map();
const costBooks=new Map();
const currentBrand=()=>branches?.current().brandId||'default-brand';
function brandCostFile(id){branches.brand(id);return id==='default-brand'?orderFile():path.join(app.getPath('userData'),'品牌成本',id+'.sqlite3')}
function costBook(id=currentBrand()){
 const file=brandCostFile(id);
 if(!costBooks.has(id)){
  fs.mkdirSync(path.dirname(file),{recursive:true});const book=new Orders(file);
  if(id!=='default-brand')book.db.prepare("INSERT OR IGNORE INTO catalog_revisions(since,id,matching) VALUES('0001-01-01',?,'exact')").run('brand-'+id);
  costBooks.set(id,book);
 }
 return costBooks.get(id);
}
function brandForStore(platform,store){
 const matches=branches.data.branches.filter(b=>b.shops[platform]===store),ids=new Set(matches.map(b=>b.brandId));
 if(ids.size>1)throw Error('同一平台门店关联了多个品牌，请核对门店设置。');
 return matches[0]?.brandId||branches.data.branches.find(b=>b.id==='default')?.brandId||'default-brand';
}
function dbFor(platform,brandId=currentBrand()){
 costBook(brandId);
 if(platform!=='meituan'&&!externalOrderDbs.has(platform))externalOrderDbs.set(platform,new Orders(orderFile(platform),{platform}));
 const db=platform==='meituan'?orderDb:externalOrderDbs.get(platform);db.useCostFile(brandCostFile(brandId));return db;
}
function visibleOrderStores(platform,db){
 const current=branches.current(),linked=current.shops[platform];
 if(linked)return [linked];
 if(current.id!=='default')return [];
 const assigned=new Set(branches.data.branches.map(b=>b.shops[platform]).filter(Boolean));
 return db.stores().filter(store=>!assigned.has(store));
}
function markBrandDirty(brandId,since='0001-01-01'){
 for(const {id:platform} of platforms){
  const db=dbFor(platform,brandId);
  const dates=db.db.prepare('SELECT DISTINCT store,day FROM orders WHERE day>=?').iterate(since);
  for(const {store,day} of dates){
   if(brandForStore(platform,store)===brandId)markDirty({platform,store,day});
  }
 }
 orderUpdates(true);queueExport();
}
const orderUpdates=(invalidate=false)=>{if(invalidate)orderCache=null;if(win&&!win.isDestroyed())win.webContents.send('delivery:orders',watchStatus)};
const exportsInProgress=new Map();
function workbookJob(file,workerData,maxOldGenerationSizeMb){
 return new Promise((resolve,reject)=>{
  const w=new Worker(path.join(__dirname,file),{workerData,resourceLimits:{maxOldGenerationSizeMb}});
  w.once('message',r=>r.ok?resolve(r.data):reject(Error(r.error)));
  w.once('error',reject);
  w.once('exit',code=>reject(Error('订单表处理未完成（'+code+'）。')));
 });
}
function listOrderFiles(){
 const stores=Object.fromEntries(platforms.map(({id})=>[id,visibleOrderStores(id,dbFor(id))]));
 return orderFiles.list(stores);
}
async function selectedOrderFiles(ids){
 const branch=branches.current().id;
 const {files}=await listOrderFiles();
 if(branch!==branches.current().id)throw Error('门店已切换，请刷新后重新选择。');
 const allowed=new Map(files.map(file=>[file.id,file]));
 const chosen=ids.map(id=>allowed.get(id));
 if(chosen.some(file=>!file))throw Error('表格已更新或移走，请刷新列表后重新选择。');
 return chosen;
}
async function openExportFolder(directory){
 await fs.promises.mkdir(directory,{recursive:true});
 if(qa)return directory;
 const error=await shell.openPath(directory);
 if(error)throw Error('无法打开保存目录，请检查路径或重新选择。');
 return true;
}
function runExport(store,day,platform='meituan'){
 const dest=orderFiles.orderPath(platform,store,day),brandId=brandForStore(platform,store),costFile=brandCostFile(brandId);dbFor(platform,brandId);
 if(exportsInProgress.has(dest))return exportsInProgress.get(dest);
 fs.mkdirSync(path.dirname(dest),{recursive:true});
 const job=workbookJob('order-xls.cjs',{file:orderFile(platform),costFile:costFile===orderFile(platform)?undefined:costFile,brandName:branches.brand(brandId).name,platform,platformName:platformName(platform),dest,store,day},192)
  .then(()=>{
   if(win&&!win.isDestroyed())win.webContents.send('delivery:workbook');
   return dest;
  }).finally(()=>exportsInProgress.delete(dest));
 exportsInProgress.set(dest,job);return job;
}
let exportNotice='',exportTimer,exporting=false;
function queueExport(delay=4000){
 if(!dirty.size||exporting||exportTimer)return;
 exportTimer=setTimeout(async()=>{
  exportTimer=null;
  const first=dirty.entries().next().value;if(!first)return;const [key,scope]=first;
  dirty.delete(key);exporting=true;let retry=false;
  try{
   const previous=exportsInProgress.get(orderFiles.orderPath(scope.platform,scope.store,scope.day));
   if(previous)await previous.catch(()=>{});
   await runExport(scope.store,scope.day,scope.platform);exportNotice='XLS 已更新。';
  }
  catch(e){exportNotice=e.message;markDirty(scope);retry=true}
  finally{exporting=false;orderUpdates();if(win&&!win.isDestroyed())queueExport(retry?30000:4000)}
 },delay);
}
function stopOrders(message){
 if(watch&&!watch.stopped){watch.stop();watchStatus={...watchStatus,status:'paused',message:message||(watch.replace?'重新采集已暂停，原订单已保留。':'订单采集已暂停。')};queueExport();orderUpdates()}
 watch=null;
}
async function startOrders(args,{once=false,check=()=>{}}={}){
 check();
 if(branchSwitch)throw Error('正在切换门店，请稍候。');
 const branchId=branches.current().id;
 const platform=orderPlatform(args.platform),t=views.get(platform),replace=args.replace===true,startedDay=dayCN(),db=dbFor(platform),makeScript=orderAdapters[platform];
 let store=String(args.store||'').trim();
 const day=replace||once||(qa&&validDay(args.day))?args.day:startedDay;
 if(!validDay(day)||(!qa&&day>startedDay))throw Error('请选择有效的数据日期。');
 if(!validShop(store)||args.confirmed!==true)throw Error('请核对'+platformName(platform)+'网页顶部的完整店名，并确认只筛选了所选日期的全部订单。');
 if(!t&&active===platform&&parkedReason)throw Error('网页已释放。请返回平台重新打开网页，核对日期和筛选后再采集。');
 if(platform==='jd'&&t&&jdVerification(t.view.webContents.getURL()))throw Error(jdVerificationMessage);
 if(t&&requiresLogin(platform,t.view.webContents.getURL()))throw Error(loginMessage);
 if(!t||t.loading||active!==platform)throw Error('请先打开'+platformName(platform)+'订单列表。');
 if(watch&&!watch.stopped&&(!replace||watch.replace))throw Error('已经在采集，请先停止当前任务。');
 const wc=t.view.webContents,url=wc.getURL(),rev=t.revision;
 const permitted=f=>{
  const u=safeUrl(f.url,t.platform);
  if(!u||/^(?:epassport|passport|login|account)\./.test(u.hostname))return false;
  if(platform==='jd')return f===wc.mainFrame&&u.hostname==='store.jddj.com';
  return (platform==='taobao'?/(?:^|\.)ele\.me$/:/(?:^|\.)meituan\.com$/).test(u.hostname);
 };
 const exec=(f,a,x)=>f===wc.mainFrame&&platform==='meituan'?wc.executeJavaScriptInIsolatedWorld(1001,[{code:makeScript(a,x)}]):f.executeJavaScript(makeScript(a,x));
 const frames=wc.mainFrame.framesInSubtree.filter(permitted).slice(0,10),options=[];
 const shellAction=platform==='meituan'&&frames.some(f=>f!==wc.mainFrame&&new URL(f.url).pathname==='/new_fe/orderbusiness')?'store':'shell';
 const shell=frames.includes(wc.mainFrame)?await deadline(exec(wc.mainFrame,shellAction,{store,day}),4500).catch(()=>null):null;
 check();
 let reason=shell?.ok?'':shell?.reason||'';
 for(const f of frames){
  const r=await deadline(exec(f,'read',{store,day,verifyDay:replace||once,shellVerified:f!==wc.mainFrame&&!!shell?.ok}),4500).catch(()=>null);
  check();
  if(r?.ok)options.push([f,r]);
  else if(r?.reason&&(!reason||f!==wc.mainFrame&&shell?.ok))reason=r.reason;
 }
 if(options.length!==1)throw Error(options.length?'检测到多个订单区域，请只打开一份订单列表。':reason||'当前未识别订单列表。请先打开全部订单，展开一条订单商品后重试。');
 if(t.revision!==rev||wc.getURL()!==url||active!==platform)throw Error('页面已切换，请重试。');
 const [[frame,initial]]=options;
 if(once&&initial.rows.some(r=>r.day!==day))throw Error('网页订单包含其他日期，请只筛选 '+day+' 单日。');
 if(replace&&(initial.empty||!initial.rows.length||initial.rows.some(r=>r.day!==day)))throw Error('没有找到所选门店和日期的单日订单，请核对筛选。原订单已保留。');
 const frameUrl=frame.url;
 store=branches.bindShop(platform,store);
 const scope={platform,store,day};
 if(replace)stopOrders();
 watch=new OrderWatch({db,scope,replace,once:once||replace&&day!==startedDay&&!qa,poll:qa?900:platform==='meituan'?15000:30000,
  ...(platform==='jd'&&!qa?{wait:1800,timeout:12000}:{}),
  run:async(action,data)=>{
   const shellVerified=frame!==wc.mainFrame&&!!shell?.ok;
   if(shellVerified){
    const current=await deadline(exec(wc.mainFrame,shellAction,{store,day,interaction:shell.interaction}),4500);
    if(!current?.ok)return {ok:false,reason:current?.reason||'外层门店页面已改变，请重新启动。'};
   }
   const result=await deadline(exec(frame,action,{...data,verifyDay:replace||once,interaction:initial.interaction,shellVerified}),6500);
   if(once&&action==='read'&&result?.rows?.some(r=>r.day!==day))throw Error('网页订单包含其他日期，已暂停本平台采集。');
   return result;
  },
  alive:()=>{
   if(wc.isDestroyed())return false;
   if(platform==='jd'&&jdVerification(wc.getURL()))throw Error(jdVerificationMessage);
   if(requiresLogin(platform,wc.getURL()))throw Error(loginMessage);
   return branches.current().id===branchId&&active===platform&&!frame.detached&&wc.getURL()===url&&frame.url===frameUrl&&t.revision===rev&&(qa||dayCN()===startedDay);
  },
  notify:s=>{
   watchStatus=s;
   if(['watching','paused','done','partial'].includes(s.status))queueExport();
   orderUpdates();
  },
  updated:()=>{markDirty(scope);orderUpdates(true)}
 });
 if(!replace&&db.head(store,day)!==null)markDirty(scope);
 watch.set(replace?'rebuilding':'backfill',replace?'正在准备重新采集，原订单仍可查看。':'正在准备订单采集…');void watch.loop();return scope;
}
const views=new Map(),fixtureSessions=new WeakSet(),recentPages=new Map();
const index=path.join(__dirname,'index.html'),entry=pathToFileURL(index).href;
const source=p=>views.get(p.id);
const fixtureOrigin='https://fixture.jddj.com';
const publish=()=>{if(win&&!win.isDestroyed())win.webContents.send('delivery:update',browserState())};
function browserState(){
 if(!active)return null;
 const t=views.get(active);
 const url=t&&!t.view.webContents.isDestroyed()?t.view.webContents.getURL():'';
 const supportedLogin=!!loginPage(active,url);
 return {id:active,branchId:branches.current().id,branchName:branches.current().name,
  address:t?.address||recentPages.get(pageKey(active))||branches.home(active),
  loading:!!t?.loading,error:t?.error||'',canBack:t?.view.webContents.navigationHistory.canGoBack()||false,
  loginRequired:requiresLogin(active,url),supportedLogin,savedLogin:supportedLogin&&loginMemory.has(t.partition),
  parked:!t,parkedReason:!t?parkedReason:''};
}
const branchState=()=>({...branches.snapshot(),browser:browserState()});
function browserIssue(contents,kind,raw,code){
 const t=[...views.values()].find(x=>x.view.webContents===contents);
 if(!t)return;
 let host='';try{host=new URL(raw).hostname}catch{}
 const last=t.issues.at(-1);
 if(last&&last.kind===kind&&last.host===host&&last.code===code){last.count++;last.at=new Date().toISOString();return}
 t.issues.push({at:new Date().toISOString(),kind,host,code,count:1});if(t.issues.length>80)t.issues.shift();
}
const pageKey=platform=>branches.current().id+'/'+platform;
function rememberPage(platform,raw){
 const url=safeUrl(raw,platform);
 const host={meituan:'waimaie.meituan.com',taobao:'melody.shop.ele.me',jd:'store.jddj.com'}[platform.id];
 if(!url||url.hostname!==host||/login|signin|passport|verify|risk_handler/i.test(url.pathname+url.hash))return;
 if(/(?:token|ticket|password|session|code)=/i.test(url.hash))return;
 const page=url.origin+url.pathname+url.hash,home=new URL(branches.home(platform.id));
 const value=page===home.origin+home.pathname+home.hash?home.href:page;
 if(recentPages.get(pageKey(platform.id))===value)return;
 recentPages.set(pageKey(platform.id),value);
 try{fs.writeFileSync(path.join(app.getPath('userData'),'平台页面.json'),JSON.stringify([...recentPages]),'utf8')}catch{}
}
async function releaseTab(id,checkpoint=true){
 const t=views.get(id);
 if(!t)return;
 if(id===active)loginAssistant.reset();
 views.delete(id);
 const wc=t.view.webContents;
 if(merchantPointerSource===wc)watchMerchantPointer();
 win.contentView.removeChildView(t.view);
 if(!wc.isDestroyed()){
  wc.stop();
  wc.close();
  if(!wc.isDestroyed())await deadline(new Promise(resolve=>wc.once('destroyed',resolve)),4000);
 }
 if(checkpoint)await sessionCheckpoints.flush(t.session);
}
function releaseActivePage(message){
 stopOrders(message);
 parkedReason=message;
 void releaseTab(active).catch(()=>{});
 publish();
}
function resourceSnapshot(metrics=app.getAppMetrics()){
 const merchantPids=new Map(),uiPid=win.webContents.getOSProcessId();
 for(const [id,t] of views)if(!t.view.webContents.isDestroyed()){
  const wc=t.view.webContents;
  merchantPids.set(wc.getOSProcessId(),id);
  // Frames can detach during navigation; a memory sample must not interrupt the app.
  try{for(const frame of wc.mainFrame.framesInSubtree)try{merchantPids.set(frame.osProcessId,id)}catch{}}catch{}
 }
 const processes=metrics.map(({pid,type,memory})=>({
  pid,type,role:merchantPids.has(pid)?'merchant':pid===uiPid?'workspace':'runtime',platform:merchantPids.get(pid)||'',
  workingMB:Math.round(memory.workingSetSize/1024),
  privateMB:memory.privateBytes==null?null:Math.round(memory.privateBytes/1024)
 })).sort((a,b)=>b.workingMB-a.workingMB);
 return {liveMerchantPages:views.size,processes};
}
function pauseTaobaoBackground(t){
 const wc=t.view.webContents;
 if(t.backgroundPause||wc.isDestroyed()||wc.debugger.isAttached())return;
 try{wc.debugger.attach('1.3')}catch{return}
 const pause={paused:false};
 t.backgroundPause=pause;
 pause.ready=deadline(wc.debugger.sendCommand('Page.setWebLifecycleState',{state:'frozen'}),4000).then(()=>{
  pause.paused=true;
 }).catch(()=>{
  if(!wc.isDestroyed()&&wc.debugger.isAttached())wc.debugger.detach();
  t.backgroundPause=null;
 });
}
async function resumeTaobao(t){
 const pause=t.backgroundPause;
 if(!pause)return;
 const wc=t.view.webContents;
 pause.resume??=(async()=>{
  await pause.ready;
  if(!pause.paused||wc.isDestroyed())return;
  if(!wc.debugger.isAttached())wc.debugger.attach('1.3');
  await deadline(wc.debugger.sendCommand('Page.setWebLifecycleState',{state:'active'}),4000);
 })().finally(()=>{
  if(!wc.isDestroyed()&&wc.debugger.isAttached())wc.debugger.detach();
  t.backgroundPause=null;
 });
 await pause.resume;
}
function checkBrowserResources(now=Date.now(),metrics){
 if(!views.size||closing||branchSwitch||watchStarting)return;
 const {processes}=resourceSnapshot(metrics);
 for(const [id,t] of views){
  if(t.domReady)t.configureReporting?.();
  const reporting=t.reporting?.snapshot(now);
  if(id==='taobao'&&id!==active&&t.domReady&&!t.view.getVisible()&&reporting?.pausedUntil&&reporting.blocked>=60)pauseTaobaoBackground(t);
  const peak=processes.filter(p=>p.role==='merchant'&&p.platform===id).reduce((max,p)=>Math.max(max,p.workingMB,p.privateMB||0),0);
  if(peak<1536){t.overLimitSince=null;continue}
  t.overLimitSince??=now;
  if(peak<2560&&now-t.overLimitSince<highMemoryMs)continue;
  lastMemoryRelease={at:new Date(now).toISOString(),platform:id,peakRendererMB:peak,processes};
  fs.promises.writeFile(memoryEventFile(),JSON.stringify(lastMemoryRelease,null,2),'utf8').catch(()=>{});
  const message='平台网页内存过高，已释放网页并暂停采集。已保存的订单会保留，重新打开网页后可继续采集。';
  batchJob?.cancel(message);stopOrders(message);
  if(id===active)releaseActivePage(message);else void releaseTab(id).catch(()=>{});
 }
}
const memoryEventFile=()=>path.join(app.getPath('userData'),'网页内存事件.json');
async function openPlatform(id){
 const p=platforms.find(p=>p.id===id);if(!p)throw Error('请选择有效的平台。');
 if(active!==p.id){stopOrders();loginAssistant.reset()}
 active=p.id;parkedReason='';
 const existed=source(p),t=tab(p);
 const home=branches.home(p.id);
 if(!existed){
  const target=qa&&!loginQA&&p.id==='jd'?(process.env.DELIVERY_BATCH_QA==='1'?home:fixtureOrigin):
   qa&&p.id==='meituan'&&(process.env.DELIVERY_ORDER_QA==='1'||process.env.DELIVERY_MEMORY_QA==='1'||process.env.DELIVERY_BATCH_QA==='1')?home.replace('https://waimaie.meituan.com/','https://fixture.waimaie.meituan.com/'):
   recentPages.get(pageKey(id))||home;
  load(t,target);
 }
 if(t.backgroundPause){
  try{await resumeTaobao(t)}
  catch{
   if(source(p)===t){
    if(id===active)parkedReason='淘宝后台网页恢复失败。请重新打开网页后继续。';
    void releaseTab(id).catch(()=>{});
   }
  }
 }
 layout();return browserState();
}
async function switchBranch(args,adding=false){
 if(branchSwitch||watchStarting)throw Error('正在读取或切换页面，请稍候再切换门店。');
 if(adding){branches.checkName(args.name);branches.brand(args.brandId||currentBrand())}
 else if(!branches.data.branches.some(b=>b.id===args.id))throw Error('请选择已有门店。');
 if(!adding&&branches.current().id===args.id)return branchState();
 branchSwitch=true;
 try{
  loginAssistant.reset();
  stopOrders();
  batchJob?.cancel('切换门店，已停止本次一键采集。');
  await batchJob?.completion;
  await Promise.all([...views.keys()].map(releaseTab));
  if(adding)branches.add(args.name,args.brandId||currentBrand());else branches.select(args.id);
  orderCache=null;watchStatus={status:'idle',message:'已切换门店，请核对平台登录账号后开始采集。'};
  parkedReason='';
  if(active&&bounds&&!win.isMinimized())await openPlatform(active);
  return branchState();
 }finally{branchSwitch=false}
}
function merchantPointer(_event,input){
 if(input.type!=='mouseMove'&&input.type!=='mouseEnter')return;
 watchMerchantPointer();
 if(win&&!win.isDestroyed())win.webContents.send('delivery:merchant-pointer');
}
function watchMerchantPointer(contents=null){
 if(contents===merchantPointerSource)return;
 if(merchantPointerSource&&!merchantPointerSource.isDestroyed())merchantPointerSource.off('before-mouse-event',merchantPointer);
 merchantPointerSource=contents;
 contents?.on('before-mouse-event',merchantPointer);
}
function layout(){
 if(!win||win.isDestroyed())return;
 const [w,h]=win.getContentSize();
 let pointerSource=null;
 for(const [id,t] of views){
  const b=bounds,visible=Boolean(id===active&&b&&b.width>0&&b.height>0&&b.x<w&&b.y<h&&!win.isMinimized());
  if(visible){
   t.view.setBounds({x:b.x,y:b.y,width:Math.min(w-b.x,b.width),height:Math.min(h-b.y,b.height)});
   if(b.sidebarHover)pointerSource=t.view.webContents;
  }
  t.view.setVisible(visible);
 }
 // The embedded merchant view can receive the pointer before the shell receives a leave event.
 watchMerchantPointer(pointerSource);
 loginAssistant.layout();
}
function tab(p){
 if(source(p))return source(p);
 const partition=branches.partition(p.id),ses=session.fromPartition(partition);
 sessionCheckpoints.track(ses);
 loginAssistant.register(ses);
 if(p.id==='taobao')ses.setUserAgent(compatibleUserAgent(app.userAgentFallback,app.getName(),app.getVersion()),'zh-CN,zh,en-US,en');
 ses.setPermissionCheckHandler((contents,permission,origin,details)=>{
  const allow=allowedStorage(p,contents&&!contents.isDestroyed()?contents.getURL():'',details.requestingUrl||origin,permission);
  if(!allow&&contents&&permission.includes('storage-access'))browserIssue(contents,'permission',details.requestingUrl||origin,permission);
  return allow;
 });
 ses.setPermissionRequestHandler((contents,permission,callback,details)=>{
  const allow=allowedStorage(p,contents.isDestroyed()?'':contents.getURL(),details.requestingUrl,permission);
  if(!allow&&permission.includes('storage-access'))browserIssue(contents,'permission',details.requestingUrl,permission);
  callback(allow);
 });
 // Keep opened pages loaded and let Chromium throttle hidden animations and timers.
 const view=new WebContentsView({
  webPreferences:{partition,contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:true,
   ...(p.id==='taobao'?{preload:path.join(__dirname,'taobao-performance.cjs')}:{})}
 });
 // Background collection still needs a real viewport for responsive merchant pages and nested frames.
 const [windowWidth,windowHeight]=win.getContentSize();
 view.setBounds({x:0,y:0,width:Math.max(1000,windowWidth-260),height:Math.max(650,windowHeight-180)});
 view.setVisible(false);win.contentView.addChildView(view);
 const wc=view.webContents,t={view,platform:p,partition,session:ses,revision:0,address:branches.home(p.id),loading:false,domReady:false,error:'',issues:[],overLimitSince:null};
 views.set(p.id,t);
 if(p.id==='taobao'){
  const configure=frame=>{
   if(source(p)!==t)return;
   try{
    if(!['https://melody.shop.ele.me','https://napos-order-pc.faas.ele.me'].includes(new URL(frame.url).origin))return;
    return deadline(frame.executeJavaScript(reportingScript),2000).catch(()=>{});
   }catch{}
  };
  t.configureReporting=()=>{
   if(t.performancePending||t.backgroundPause||wc.isDestroyed())return;
   t.performancePending=true;
   let frames=[];try{frames=wc.mainFrame.framesInSubtree.slice(0,10)}catch{}
   void Promise.allSettled(frames.map(configure)).finally(()=>{t.performancePending=false});
  };
  wc.on('frame-created',(_event,{frame})=>frame.on('dom-ready',()=>configure(frame)));
  wc.on('dom-ready',()=>{
   t.configureReporting();
  });
 }
 const guard=(event,url,_sameDocument,legacyMainFrame)=>{
  const target=event.url||url,isMainFrame=event.isMainFrame??legacyMainFrame??true;
  if(!allowedNavigation(target,p,isMainFrame)){browserIssue(wc,'navigation',target,isMainFrame?'main-frame-blocked':'subframe-blocked');event.preventDefault()}
 };
 wc.on('will-navigate',guard);wc.on('will-redirect',guard);
 wc.setWindowOpenHandler(({url})=>{
  if(safeUrl(url,p))setImmediate(()=>{if(source(p)===t)load(t,url)});return {action:'deny'};
 });
 wc.on('did-start-navigation',event=>{
  if(event.isMainFrame&&!event.isSameDocument){
   if(active===p.id)loginAssistant.dismiss();
   t.revision++;t.domReady=false;t.loading=true;t.error='';publish();
  }
 });
 wc.on('did-start-loading',()=>{t.loading=!t.domReady&&wc.isLoadingMainFrame();if(t.loading)t.error='';publish()});
 // Background telemetry and long-lived requests must not lock an already rendered document.
 wc.on('dom-ready',()=>{t.domReady=true;t.loading=false;t.error='';sessionCheckpoints.schedule(ses);publish();void loginAssistant.verifyDestination(t);void loginAssistant.fillDefault(t)});
 wc.on('did-stop-loading',()=>{t.loading=false;publish()});
 const navigated=(_event,url)=>{
  if(source(p)!==t)return;
  const u=safeUrl(url,p);t.address=u?u.origin+u.pathname:'';t.revision++;
  if(active===p.id&&requiresLogin(p.id,url))stopOrders(loginMessage);
  if(active===p.id)loginAssistant.dismiss();
  rememberPage(p,url);publish();
  void loginAssistant.verifyDestination(t);
  void loginAssistant.fillDefault(t);
 };
 wc.on('did-navigate',navigated);wc.on('did-navigate-in-page',(e,u,isMain)=>{if(isMain)navigated(e,u)});
 wc.on('did-fail-load',(_e,code,_desc,url,isMain)=>{if(code!==-3)browserIssue(wc,'load',url,code);if(isMain&&code!==-3){t.loading=false;t.error='页面未能打开（'+code+'）。请检查网络或粘贴平台的商家后台网址。';publish()}});
 if(p.id==='taobao'){
  t.reporting=taobaoReportingBackoff();
  const requestTab=details=>{
   const current=views.get('taobao'),contents=current?.view.webContents;
   return contents&&!contents.isDestroyed()&&contents.id===details.webContentsId?current:null;
  };
  ses.webRequest.onBeforeRequest(reportingFilter,(details,callback)=>{
   callback({cancel:requestTab(details)?.reporting.shouldBlock(details)??false});
  });
  ses.webRequest.onErrorOccurred({urls:['https://*/*']},details=>{
   if(details.error==='net::ERR_ABORTED'||details.error==='net::ERR_BLOCKED_BY_CLIENT'&&isTaobaoReporting(details))return;
   const current=requestTab(details);
   if(!current)return;
   current.reporting.noteFailure(details);
   browserIssue(current.view.webContents,'request',details.url,details.error);
  });
 }
 wc.on('render-process-gone',()=>{if(active===p.id)loginAssistant.reset();t.domReady=false;t.loading=false;t.revision++;t.error='页面已停止响应，请点刷新重试。';publish()});
 if(loginQA&&!fixtureSessions.has(ses))ses.protocol.handle('https',req=>require('./login-smoke.cjs').response(p.id,req.url));
 if(qa&&!loginQA&&p.id==='jd'&&!fixtureSessions.has(ses))ses.protocol.handle('https',req=>{
  if(process.env.DELIVERY_BATCH_QA==='1')return require('./batch-smoke.cjs').response(p.id,req.url);
  if(process.env.DELIVERY_JD_QA==='1'||process.env.DELIVERY_BATCH_QA==='1')return require('./jd-smoke.cjs').response(req.url);
  if(new URL(req.url).origin===fixtureOrigin)return new Response(require('./smoke.cjs').fixture,{headers:{'Content-Type':'text/html; charset=utf-8'}});
  return net.fetch(req,{bypassCustomProtocolHandlers:true});
 });
 if(qa&&p.id==='meituan'&&(process.env.DELIVERY_ORDER_QA==='1'||process.env.DELIVERY_MEMORY_QA==='1'||process.env.DELIVERY_BATCH_QA==='1')&&!fixtureSessions.has(ses))ses.protocol.handle('https',req=>{
  if(process.env.DELIVERY_BATCH_QA==='1')return require('./batch-smoke.cjs').response(p.id,req.url);
  if(new URL(req.url).hostname==='fixture.waimaie.meituan.com'){
   const o=require('./order-smoke.cjs');return new Response(new URL(req.url).pathname==='/fixture.js'?o.fixtureJS:o.fixture,{headers:{'Content-Type':new URL(req.url).pathname==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8'}});
  }
  return net.fetch(req,{bypassCustomProtocolHandlers:true});
 });
 if(qa&&!loginQA&&p.id==='taobao'&&!fixtureSessions.has(ses))ses.protocol.handle('https',req=>process.env.DELIVERY_BATCH_QA==='1'?require('./batch-smoke.cjs').response(p.id,req.url):require(process.env.DELIVERY_TAOBAO_QA==='1'?'./taobao-smoke.cjs':'./browser-smoke.cjs').response(req.url));
 fixtureSessions.add(ses);return t;
}
function load(t,url){
 const u=safeUrl(url,t.platform);if(!u)throw Error('请输入当前平台的 HTTPS 官方网址。');
 t.view.webContents.loadURL(u.href).catch(e=>{if(source(t.platform)===t&&!t.domReady&&!/ERR_ABORTED/.test(e?.message||'')&&!t.error){t.loading=false;t.error='页面未能打开，请检查网址和网络。';publish()}});
}
const deadline=(promise,ms)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('读取网页超时，请等待加载完成后重试。')),ms);Promise.resolve(promise).then(resolve,reject).finally(()=>clearTimeout(timer))});
const batchPublish=state=>{if(win&&!win.isDestroyed())win.webContents.send('delivery:batch',state)};
async function collectBatchPlatform(row,job,progress){
 const guard=()=>{job.guard();if(closing||branches.current().id!==job.branchId)throw Error('门店已切换，本次采集已停止。')};
 guard();await openPlatform(row.platform);guard();
 if(!views.has(row.platform))throw Error('平台网页未恢复，请打开网页后重试。');
 const t=views.get(row.platform),wc=t.view.webContents;
 try{
  const preparationStart=Date.now(),expires=preparationStart+(qa?18000:60000),opened=new Set();let prepared=false,reason='等待平台网页加载';
  while(Date.now()<expires){
   guard();if(wc.isDestroyed())throw Error('平台网页已关闭，请重新采集。');
   if(t.error&&!t.loading)throw Error(t.error);
   if(row.platform==='jd'&&jdVerification(wc.getURL()))throw Error(jdVerificationMessage);
   if(requiresLogin(row.platform,wc.getURL()))throw Error(loginMessage);
   if(t.domReady&&!t.loading){
    const frames=wc.mainFrame.framesInSubtree.filter(f=>{const url=safeUrl(f.url,t.platform);return url&&!/imChat|\/\/im\./i.test(f.url)&&(row.platform==='jd'?url.hostname==='store.jddj.com':row.platform==='taobao'?/(?:^|\.)ele\.me$/.test(url.hostname):/(?:^|\.)meituan\.com$/.test(url.hostname))}).slice(0,10).sort((a,b)=>Number(b!==wc.mainFrame)-Number(a!==wc.mainFrame));
    const hasMeituanOrders=row.platform==='meituan'&&frames.some(f=>f!==wc.mainFrame&&new URL(f.url).pathname==='/new_fe/orderbusiness');
    let response=null;
    for(const frame of frames){
     const r=await deadline(frame.executeJavaScript(prepareScript(row.platform,{day:job.day,today:dayCN(),allowNavigation:frame===wc.mainFrame&&!hasMeituanOrders,allowNavigate:qa||Date.now()-preparationStart>4000})),4500).catch(()=>null);
     guard();if(r?.blocked)throw Error(r.reason);
     if(r?.ready||r?.changed||r?.url){response=r;break}
     if(r?.reason)reason=r.reason;
    }
    if(response?.url&&!opened.has(response.url)&&wc.getURL()!==response.url){opened.add(response.url);load(t,response.url);progress('正在进入订单列表')}
    else if(response?.changed)progress('正在设置全部订单和单日日期');
    else if(response?.ready){prepared=true;break}
   }
   await new Promise(r=>setTimeout(r,qa?150:700));
  }
  if(!prepared)throw Error(reason==='等待平台网页加载'?'平台网页未加载完成，请打开平台检查登录和网络后重试。':reason);
  guard();progress('正在展开商品、翻页并采集订单');
  let scope;const readDeadline=Date.now()+15000;
  while(!scope){
   guard();
   try{scope=await startOrders({platform:row.platform,store:row.store,day:job.day,confirmed:true},{once:true,check:guard})}
   catch(e){if(Date.now()>=readDeadline||!/尚未|等待|未识别|包含其他日期|没有读到/.test(e.message))throw e;await new Promise(r=>setTimeout(r,700))}
  }
  const task=watch;
  while(!task.stopped){guard();progress(watchStatus.message);await new Promise(r=>setTimeout(r,qa?100:500))}
  guard();if(!['done','partial'].includes(watchStatus.status))throw Error(watchStatus.message||'采集暂停，请核对平台页面。');
  const partial=watchStatus.status==='partial',message=watchStatus.message;
  const count=dbFor(scope.platform).summary(scope.store,scope.day).total;
  const audit=dbFor(scope.platform).captureState(scope.store,scope.day);
  progress('正在生成 XLS');const file=await runExport(scope.store,scope.day,scope.platform);
  guard();return {file,orders:count,expected:audit?.expected??null,issues:audit?.issues??0,difference:audit?.difference??null,...(partial?{status:'partial',message:'已生成部分数据 XLS。'+message}:{message:`已生成 XLS。网页共 ${audit?.expected??'未识别'} 单，已录入 ${count} 单。`})};
 }finally{stopOrders()}
}
function startBatch(args){
 if(batchRunning()||watchStarting||branchSwitch)throw Error('正在执行采集或切换门店，请稍候。');
 if(!validDay(args.day)||args.day>dayCN())throw Error('请选择有效的单日日期。');
 const shops=Object.fromEntries(platforms.map(({id})=>[id,String(args.shops?.[id]||branches.current().shops[id]||'').trim()]));
 if(Object.values(shops).some(name=>!validShop(name)))throw Error('请填写三个平台网页顶部的完整店名。');
 loginAssistant.reset();
 stopOrders();
 batchJob=new PlatformBatch({branchId:branches.current().id,day:args.day,shops,collect:collectBatchPlatform,notify:batchPublish,
  finish:async()=>{layout()}});
 batchJob.completion=batchJob.run();return batchJob.snapshot();
}
async function loginAction(action,args){
 const p=platforms.find(p=>p.id===args.platform),branch=branches.current();
 const sameBranch=()=>!closing&&!branchSwitch&&branches.current().id===args.branchId;
 if(!p||!sameBranch())throw Error('请先选择要操作的门店和平台。');
 const partition=branches.partition(p.id);
 if(action==='login:forget'){
  const account=args.id?loginMemory.choices(partition).find(r=>r.id===args.id):null;
  if(args.id&&!account)throw Error('这组账号已移除。');
  const label=account?`${p.name}账号「${account.account}」`:`${p.name}的本机账号记录`;
  const confirmed=loginQA||!(await dialog.showMessageBox(win,{type:'question',title:'移除已记住的账号',
   message:`移除「${branch.name}」的${label}？`,detail:'平台网页会保留当前登录状态。',
   buttons:['移除','取消'],defaultId:1,cancelId:1,noLink:true})).response;
  if(!confirmed)return false;
  if(!sameBranch())throw Error('门店已切换，请重新操作。');
  loginAssistant.reset();loginMemory.forget(partition,args.id);publish();return true;
 }
 const t=source(p),wc=t?.view.webContents;
 const page=wc&&!wc.isDestroyed()?loginPage(p.id,wc.getURL()):null,revision=t?.revision;
 const verify=()=>{
  if(!page||!sameBranch()||batchRunning()||active!==p.id||source(p)!==t||t.partition!==partition||t.revision!==revision||wc.isDestroyed()||wc.getURL()!==page.href||!t.view.getVisible()){
   throw Error('请打开当前门店的官方账号密码登录页，再使用账号记忆。');
  }
 };
 verify();
 const run=(mode,credentials)=>deadline(wc.executeJavaScriptInIsolatedWorld(1002,[{code:loginScript(page,mode,credentials)}]),4000)
  .catch(()=>{throw Error('无法读取登录表单，请确认网页已加载，再试一次。')});
 if(action==='login:fill'){
  const applied=await run('fill',loginMemory.load(partition,page.origin));
  verify();
  if(!applied)throw Error('请在平台切换到账号密码登录，再点「填入已记住账号」。');
  return true;
 }
 if(!await run('ready'))throw Error('请先在网页登录表单填写账号和密码，再点保存。');
 verify();
 const confirmed=loginQA||!(await dialog.showMessageBox(win,{type:'question',title:'记住账号密码',
  message:`在本机记住「${branch.name}」的${p.name}账号密码？`,detail:'已保存的账号可在此平台登录时填入，密码由当前 Windows 用户加密保存。',
  buttons:['记住','取消'],defaultId:1,cancelId:1,noLink:true})).response;
 if(!confirmed)return false;
 verify();
 const credentials=await run('read');
 verify();
 loginMemory.save(partition,page.origin,credentials);publish();return true;
}
async function handle(action,args){
 if(closing)throw Error('软件正在保存登录状态并退出，请稍候。');
 if(batchRunning()&&['platform','navigate','home','back','reload','orders:start','branches:rename'].includes(action))throw Error('一键采集正在运行，请先点「停止一键采集」再操作平台网页。');
 switch(action){
  case 'login:list':return platforms.map(p=>{
   const partition=branches.partition(p.id);
   try{const accounts=loginMemory.choices(partition);return {id:p.id,saved:accounts.length>0,accounts}}
   catch{return {id:p.id,saved:true,accounts:[],unreadable:true}}
  });
  case 'login:save':case 'login:fill':case 'login:forget':return loginAction(action,args);
  case 'batch:start':return startBatch(args);
  case 'batch:state':return batchJob?.snapshot()||{status:'idle',rows:[]};
  case 'batch:stop':batchJob?.cancel();stopOrders();return true;
  case 'state':return {platforms:platforms.map(({id,name,home})=>({id,name,home})),browser:browserState(),branches:branches.snapshot(),version:app.getVersion()};
  case 'branches:add':return await switchBranch(args,true);
  case 'branches:select':return await switchBranch(args);
  case 'branches:rename':if(branchSwitch)throw Error('正在切换门店，请稍候。');branches.rename(args.id,args.name);return branchState();
  case 'brands:add':branches.addBrand(args.name);return branchState();
  case 'branches:brand':{
   if(branchSwitch||watchStarting||batchRunning()||watch&&!watch.stopped)throw Error('请先暂停采集，再修改门店品牌。');
   branches.brand(args.brandId);branchSwitch=true;
   try{await Promise.allSettled([...exportsInProgress.values()]);branches.setBrand(args.id,args.brandId);costBook(args.brandId);markBrandDirty(args.brandId);return branchState()}finally{branchSwitch=false}
  }
  case 'platform':if(branchSwitch)throw Error('正在切换门店，请稍候。');return openPlatform(args.id);
  case 'browser:diagnostic':{
   const t=views.get(active);
   const taobao=views.get('taobao');
   const result={version:app.getVersion(),chromium:process.versions.chrome,platform:active,
    loadingMainFrame:t?.view.webContents.isLoadingMainFrame()||false,documentReady:!!t?.domReady,
     collectionBlocked:!t||t.loading||!!t.error||requiresLogin(active,t.view.webContents.getURL()),issues:structuredClone(t?.issues||[]),
     loginRequired:!!t&&requiresLogin(active,t.view.webContents.getURL()),sessionCheckpoint:sessionCheckpoints.status(t?.session),
     taobaoReporting:taobao?{...taobao.reporting.snapshot(),backgroundPaused:!!taobao.backgroundPause?.paused}:null,...resourceSnapshot(),lastMemoryRelease,
     orderCollection:platforms.map(({id:platform})=>{
      const store=branches.current().shops[platform],day=watchStatus.day||dayCN(),db=dbFor(platform);
      if(!store)return {platform,day,configured:false};
      return {platform,day,audit:db.captureState(store,day),pending:db.issues(store,day).map(x=>({page:x.page,serial:x.serial,expectedKinds:x.expectedKinds,expectedQuantity:x.expectedQuantity,readKinds:x.products.length,readQuantity:x.products.reduce((n,p)=>n+(p.quantity||0),0),reason:x.reason}))};
     })};
   if(qa)return result;
   const file=await dialog.showSaveDialog(win,{defaultPath:'外卖监控-网页诊断.json',filters:[{name:'脱敏网页诊断',extensions:['json']}]});
   if(file.canceled||!file.filePath)return false;
   fs.writeFileSync(file.filePath,JSON.stringify(result,null,2));return true;
  }
  case 'bounds':{
   if(!args.visible)bounds=null;
   else{
    const rectangle=['x','y','width','height'].map(key=>[key,args[key]]);
    if(!rectangle.every(([,value])=>Number.isFinite(value)&&value>=0&&value<=16000))throw Error('浏览器区域无效');
    bounds={...Object.fromEntries(rectangle.map(([key,value])=>[key,Math.round(value)])),sidebarHover:args.sidebarHover===true};
   }
   layout();
   return true;
  }
  case 'navigate':case 'home':case 'back':case 'reload':{
   if(branchSwitch||!active)throw Error('请先打开平台。');
   loginAssistant.reset();
   const previous=views.get(active);
   if(!previous){
    if(action==='back')return false;
    if(action==='navigate'&&(typeof args.url!=='string'||args.url.length>2400||!safeUrl(args.url.trim(),platforms.find(p=>p.id===active))))throw Error('请输入当前平台的 HTTPS 官方网址。');
    if(action==='reload'){await openPlatform(active);publish();return true}
    parkedReason='';
    const t=tab(platforms.find(p=>p.id===active));
    load(t,action==='navigate'?args.url.trim():branches.home(active));
    layout();publish();return true;
   }
   const t=previous,wc=t.view.webContents;
   stopOrders();
   if(action==='back'&&wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();
   if(action==='reload')wc.reload();
   if(action==='home')load(t,branches.home(t.platform.id));
   if(action==='navigate'){if(typeof args.url!=='string'||args.url.length>2400)throw Error('网址无效。');load(t,args.url.trim())}
   return true;
  }
  case 'orders:start':{
   if(watchStarting)throw Error('正在准备采集，请稍候。');
   watchStarting=true;try{return await startOrders(args)}finally{watchStarting=false}
  }
  case 'orders:stop':batchJob?.cancel();stopOrders();return true;
  case 'orders:state':{
   const platform=orderPlatform(args.platform),db=dbFor(platform);
   const day=validDay(args.day)?args.day:watchStatus.day||dayCN();
   const stores=visibleOrderStores(platform,db),store=stores.includes(args.store)?args.store:stores[0]||'';
   const offset=Math.max(0,Math.min(1000000,Number.isInteger(args.offset)?args.offset:0));
   const key=JSON.stringify([platform,store,day,offset,currentBrand()]);
   if(orderCache?.key!==key)orderCache={key,summary:db.summary(store,day,{offset,limit:30})};
   const summary=orderCache.summary;
   const audit=db.captureState(store,day),scopedWatch=audit?{platform,store,day,status:audit.status==='matched'?'done':audit.status==='running'?'paused':'partial',message:audit.status==='matched'?'网页 '+audit.expected+' 单，已录入 '+audit.captured+' 单，订单数量已对齐。':'已保存可用订单，请查看下方数量核对及待补齐订单。'}:{status:'idle'};
   return {summary,brandId:currentBrand(),brandName:branches.brand(currentBrand()).name,issues:db.issues(store,day),audit,platform,store,day,stores,offset,watch:watchStatus.platform===platform&&watchStatus.store===store&&watchStatus.day===day?watchStatus:scopedWatch,exportNotice};
  }
  case 'orders:repair':{
   if(batchRunning()||watchStarting||watch&&!watch.stopped)throw Error('请先暂停采集，再保存手动补录。');
   const platform=orderPlatform(args.platform),db=dbFor(platform);
   if(!validShop(args.store)||!validDay(args.day)||!visibleOrderStores(platform,db).includes(args.store))throw Error('请先选择对应门店及日期。');
   const row=args.row||{};
   if(Array.isArray(row.products))row.products=row.products.map(p=>{
    if(!p.componentText?.trim())return p;
    const components=require('./bundle.cjs').parseComponents(p.componentText);
    if(!components)throw Error('套餐组成需完整填写每项名称和数量，例如「烧鸭 x1，五花肉 x1」。');
    return {...p,components};
   });
   db.repair(args.store,args.day,args.key,row);
   const audit=db.captureState(args.store,args.day);
   if(watchStatus.platform===platform&&watchStatus.store===args.store&&watchStatus.day===args.day&&watchStatus.status==='partial')watchStatus={...watchStatus,status:audit?.status==='matched'?'done':'partial',message:audit?.status==='matched'?'补录已保存，网页 '+audit.expected+' 单，已录入 '+audit.captured+' 单，差额 0。':'补录已保存，请继续按订单数量核对与待补齐列表处理。'};
   markDirty({platform,store:args.store,day:args.day});orderUpdates(true);queueExport(0);
   return true;
  }
  case 'orders:cost-list':return costBook(args.brandId||currentBrand()).costList(validDay(args.day)?args.day:dayCN());
  case 'orders:cost':{
   if(typeof args.value!=='string'||!/^\d{1,7}(?:\.\d{1,6})?$/.test(args.value))throw Error('成本需为非负金额，最多六位小数。');
   const brandId=args.brandId||currentBrand();
   costBook(brandId).setCost(args.name,args.since,Math.round(Number(args.value)*1000000)/10000);markBrandDirty(brandId,args.since);
   return true;
  }
  case 'orders:export':{
   if(!validShop(args.store)||!validDay(args.day))throw Error('请选择门店和日期。');
   const platform=orderPlatform(args.platform);
   if(!visibleOrderStores(platform,dbFor(platform)).includes(args.store))throw Error('请切换到对应门店后导出。');
   return runExport(args.store,args.day,platform);
  }
  case 'orders:folder':return openExportFolder(orderFiles.platformDirectory(orderPlatform(args.platform)));
  case 'reports:list':{
   const {files,unavailable}=await listOrderFiles();
   return {files:files.map(({file,size,...info})=>info),unavailable};
  }
  case 'reports:preview':{
   const files=await selectedOrderFiles([args.id]);
   const offset=Number.isInteger(args.offset)?Math.max(0,args.offset):0;
   return workbookJob('order-report-worker.cjs',{mode:'preview',files,sheet:args.sheet,offset},256);
  }
  case 'reports:export':{
   const ids=Array.isArray(args.ids)?[...new Set(args.ids)]:[];
   if(!ids.length||ids.length>12)throw Error('请勾选 1 至 12 张同一天的订单表。');
   const branch=branches.current().name;
   const files=await selectedOrderFiles(ids);
   if(files.some(file=>file.day!==files[0].day))throw Error('请选择同一天的订单表。');
   const dest=orderFiles.summaryPath(branch,files[0].day);
   await workbookJob('order-report-worker.cjs',{mode:'export',files,dest},384);
   return dest;
  }
  case 'reports:folder':return openExportFolder(orderFiles.summaryDirectory());
  case 'settings:get':return orderFiles.settings();
  case 'settings:choose':{
   const selected=qa?{filePaths:[path.join(qa,'自选表格目录')]}:await dialog.showOpenDialog(win,{title:'选择订单表和汇总的保存位置',defaultPath:orderFiles.directory,properties:['openDirectory','createDirectory']});
   if(selected.canceled||!selected.filePaths[0])return null;
   if(qa)fs.mkdirSync(selected.filePaths[0],{recursive:true});
   return orderFiles.setDirectory(selected.filePaths[0]);
  }
  case 'settings:reset':return orderFiles.setDirectory(orderFiles.defaultDirectory);
  case 'settings:open':return openExportFolder(orderFiles.directory);
 }
 throw Error('操作无效。');
}
async function boot(){
 fs.mkdirSync(app.getPath('userData'),{recursive:true});
 orderFiles=new OrderFiles(app.getPath('userData'));
 try{lastMemoryRelease=JSON.parse(fs.readFileSync(memoryEventFile(),'utf8'))}catch{}
 for(const name of ['美团外卖','淘宝闪购','京东外卖'])fs.mkdirSync(path.join(app.getPath('userData'),'订单表',name),{recursive:true});
 orderDb=new Orders(orderFile());
 branches=new Branches(path.join(app.getPath('userData'),'门店配置.json'),orderDb.stores()[0]||'');
 loginMemory=new LoginMemory(path.join(app.getPath('userData'),'本机登录记忆'),safeStorage);
 try{for(const [key,url] of JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'平台页面.json'),'utf8'))){const id=key.split('/').at(-1),p=platforms.find(p=>p.id===id);if(p&&safeUrl(url,p)&&branches.data.branches.some(b=>key===b.id+'/'+id))recentPages.set(key,url)}}catch{}
 const loginScreenshots=loginQA&&process.env.DELIVERY_LOGIN_SCREENSHOTS==='1';
 win=new BrowserWindow({width:1440,height:940,minWidth:1000,minHeight:650,title:loginScreenshots?'外卖平台监控 · 账号记忆演示':'外卖平台监控',icon:path.join(__dirname,'icon.png'),show:!qa,backgroundColor:'#17181c',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,offscreen:Boolean(qa&&!loginScreenshots)}});
 loginAssistant=new LoginAssistant({win,ipc:ipcMain,memory:loginMemory,onSaved:publish,
  source:contents=>[...views.values()].find(t=>t.view.webContents===contents),
  context:()=>{
   const tab=views.get(active);
   if(closing||branchSwitch||batchRunning()||!tab?.view.getVisible()||tab.view.webContents.isDestroyed())return null;
   const branch=branches.current();return {tab,branchId:branch.id,branchName:branch.name};
  }
 });
 win.setMenu(null);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
 win.on('close',event=>{
  if(closeReady)return;
  event.preventDefault();if(closing)return;
  closing=true;loginAssistant.reset();stopOrders();
  batchJob?.cancel();
  void (async()=>{
   await batchJob?.completion;
   await Promise.all([...views.keys()].map(id=>releaseTab(id,false)));
   await sessionCheckpoints.flushAll();
   closeReady=true;win.close();
  })().catch(()=>{
   closing=false;publish();dialog.showErrorBox('登录状态保存失败','请检查磁盘空间后重试退出。');
  });
 });
 for(const event of ['resize','minimize','restore'])win.on(event,layout);
 win.on('closed',()=>{loginAssistant.destroy();watch?.stop();clearInterval(resourceTimer);clearTimeout(exportTimer);for(const t of views.values())if(!t.view.webContents.isDestroyed())t.view.webContents.close();views.clear();for(const db of externalOrderDbs.values())db.close();for(const book of costBooks.values())book.close();orderDb.close()});
 ipcMain.handle('delivery:call',async(event,action,args={})=>{
  if(win.isDestroyed()||event.sender!==win.webContents||event.senderFrame?.url!==entry)return {ok:false,error:'无效的请求来源。'};
  try{return {ok:true,data:await handle(action,args||{})}}catch(e){return {ok:false,error:e.message}}
 });
 await win.loadFile(index);
 if(!qa)resourceTimer=setInterval(()=>checkBrowserResources(),5000);
 if(loginQA)await require('./login-smoke.cjs').run({win,qa,handle,views,loginAssistant,loginScreenshots});
 else if(qa&&process.env.DELIVERY_BRAND_QA==='1')await require('./brand-smoke.cjs').run({win,qa,handle,dbFor,branches});
 else if(qa&&process.env.DELIVERY_BUNDLE_QA==='1')await require('./bundle-smoke.cjs').run({win,qa,handle,views});
 else if(qa&&process.env.DELIVERY_RECOVERY_QA==='1')await require('./recovery-smoke.cjs').run({win,qa,handle,views});
 else if(qa&&process.env.DELIVERY_BATCH_QA==='1')await require('./batch-smoke.cjs').run({win,qa,handle,views});
 else if(qa&&process.env.DELIVERY_MEMORY_QA==='1')await require('./memory-smoke.cjs').run({win,qa,handle,views,checkBrowserResources});
 else if(qa&&process.env.DELIVERY_TAOBAO_QA==='1')await require('./taobao-smoke.cjs').run({win,qa,handle,views});
 else if(qa&&process.env.DELIVERY_JD_QA==='1')await require('./jd-smoke.cjs').run({win,qa,handle,views});
 else if(qa&&process.env.DELIVERY_ORDER_QA==='1')await require('./order-smoke.cjs').run({win,qa,orderDb});
 else if(qa)await require('./smoke.cjs').run({win,handle,qa,dbFor});
}
if(!qa&&!app.requestSingleInstanceLock())app.quit();
else{
 if(qa)app.disableHardwareAcceleration();
 app.on('second-instance',()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.focus()}});
 app.on('window-all-closed',()=>app.quit());
 app.whenReady().then(boot).catch(e=>{if(qa){fs.writeFileSync(path.join(qa,'error.txt'),e?.stack||String(e));app.exit(1)}else{dialog.showErrorBox('外卖平台监控',e?.message||String(e));app.quit()}});
}
