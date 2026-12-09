const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{app}=require('electron');
const {dayCN}=require('./orders.cjs');
const filters=()=>'<div><div><span>订单状态</span><button class="is-active">全部</button></div><div><span>下单时间</span><input value="'+dayCN()+'"><input value="'+dayCN()+'"></div></div>';
async function response(platform,raw){
 const u=new URL(raw);
 if(platform==='jd'){
  const result=require('./jd-smoke.cjs').response(raw);
  if(u.pathname==='/fixture.js')return new Response((await result.text())+';document.querySelector(".filter-box").insertAdjacentHTML("beforeend",'+JSON.stringify('<div class="item"><div>订单标签</div><span class="tag actived">全部</span><span>预订单</span></div>')+');',{headers:{'Content-Type':'text/javascript; charset=utf-8'}});
  return result;
 }
 if(platform==='meituan'){
  const {fixture,fixtureJS}=require('./order-smoke.cjs');
  if(u.pathname==='/fixture.js')return new Response(fixtureJS+';document.querySelector("header").insertAdjacentHTML("afterend",'+JSON.stringify(filters())+');'+(process.env.DELIVERY_RECOVERY_QA==='1'?'window.incompleteFixtureOrder();':''),{headers:{'Content-Type':'text/javascript; charset=utf-8'}});
  if(u.pathname==='/new_fe/business_gw')return new Response('<!doctype html><html><body><button onclick="location.href=\'/new_fe/orderbusiness\'">全部订单</button></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
  if(u.pathname!=='/new_fe/orderbusiness')return new Response('<!doctype html><html><body><header>演示餐厅(示例门店)</header><iframe style="width:1100px;height:650px" src="https://fixture.waimaie.meituan.com/new_fe/business_gw"></iframe></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
  return new Response(fixture,{headers:{'Content-Type':'text/html; charset=utf-8'}});
 }
 if(u.pathname==='/app/processing/all')return new Response('<!doctype html><html><body><button onclick="top.unsafeBatchNav=(top.unsafeBatchNav||0)+1">订单管理</button></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
 if(u.origin==='https://melody.shop.ele.me'&&u.pathname==='/')return Response.redirect('https://melody.shop.ele.me/app/shop/0000000000/order__querying');
 const original=await require('./taobao-smoke.cjs').response(raw);
 if(['/orders.js','/app/query'].includes(u.pathname))return original;
 return new Response((await original.text()).replace('</header>','</header>'+filters()+'<iframe src="https://melody.shop.ele.me/app/processing/all"></iframe>'),{headers:{'Content-Type':'text/html; charset=utf-8'}});
}
async function run({win,qa,handle,views}){
 const js=s=>win.webContents.executeJavaScript(s),wait=async fn=>{for(let i=0;i<240;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('一键采集验收超时：'+JSON.stringify(await handle('batch:state',{})))};
 const day=dayCN(),shops={meituan:'演示餐厅(示例门店)',taobao:'演示餐厅(示例门店)',jd:'演示餐厅（示例门店）'};
 let peak=0;const timer=setInterval(()=>{peak=Math.max(peak,views.size)},10);
 try{
  await wait(()=>js("!!document.querySelector('[data-platform=meituan]')"));
  await js("document.getElementById('batch').click()");
  await wait(()=>js("!!document.getElementById('batch-go')"));
  await js(Object.entries(shops).map(([id,name])=>'document.getElementById('+JSON.stringify('batch-shop-'+id)+').value='+JSON.stringify(name)).join(';')+";document.getElementById('batch-form').requestSubmit()");
  await wait(()=>js("!document.getElementById('browser').hidden&&!document.getElementById('batch-progress').hidden"));
  await wait(async()=>{const r=await handle('batch:state',{});return r.status!=='idle'&&!r.busy});
  const state=await handle('batch:state',{});
  assert.equal(state.status,'done',JSON.stringify(state));
  assert.deepEqual(state.rows.map(r=>r.orders),[3,3,3]);
  assert.equal(peak,3);assert.equal(views.size,3);
  await wait(()=>js("document.getElementById('batch-message')?.textContent.includes('三个平台均已完成')"));
  assert.equal(await js("document.getElementById('batch-shop-meituan').value"),shops.meituan,'newly bound platform store names must remain filled for the next one-click run');
  for(const row of state.rows){assert(fs.existsSync(row.file));assert.equal(fs.readFileSync(row.file).subarray(0,8).toString('hex'),'d0cf11e0a1b11ae1')}
  await js("document.getElementById('sidebar-toggle').click();document.getElementById('sidebar-pin').click()");
  await fs.promises.writeFile(path.join(qa,'batch.png'),(await win.webContents.capturePage()).toPNG());
  await handle('batch:start',{day,shops:{...shops,taobao:'错误门店'}});
  await wait(async()=>!(await handle('batch:state',{})).busy);
  const partial=await handle('batch:state',{});
  assert.equal(partial.status,'partial');assert.deepEqual(partial.rows.map(r=>r.status),['done','attention','done']);
  assert.match(partial.rows[1].message,/门店未匹配/);
  for(const platform of ['meituan','taobao','jd'])assert.equal((await handle('orders:state',{platform,store:shops[platform],day})).summary.total,3);
  await handle('batch:start',{day,shops});
  const previousContents=[...views.values()].map(t=>t.view.webContents);
  await handle('branches:add',{name:'隔离测试新门店'});
  assert.equal((await handle('batch:state',{})).status,'paused');assert(previousContents.every(w=>w.isDestroyed()));assert(views.size<=1);
  for(const platform of ['meituan','taobao','jd'])assert.equal((await handle('orders:state',{platform,day})).summary.total,0);
  fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,version:app.getVersion(),platforms:3,orders:[3,3,3],peakLiveMerchantPages:peak,exports:3,wrongStoreSkipped:true,othersContinue:true,branchSwitchStops:true,retainedPrivateDetails:false,realAccountsUsed:false},null,2));
 }finally{clearInterval(timer);win.close()}
}
module.exports={response,run};
