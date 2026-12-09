const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{app}=require('electron');
const {dayCN}=require('./orders.cjs');
const store='演示餐厅（示例门店）';
const entry='https://store.jddj.com/plus/order/all';

function response(raw){
 const u=new URL(raw);
 if(u.pathname==='/fixture.js')return new Response('('+fixture.toString()+')('+JSON.stringify(store)+','+JSON.stringify(dayCN())+')',{headers:{'Content-Type':'text/javascript; charset=utf-8'}});
 return new Response('<!doctype html><html><body><main></main><script src="/fixture.js"></script></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
}

function fixture(store,day){
 let page=1,orderShop=store;
 const orders=['9000000000000000003','9000000000000000002','9000000000000000001'];
 const expanded=new Set();
 window.visits=[];window.expandedCount=0;window.unsafe=0;
 function render(){
  const card=id=>`<div class="base-cardList-content"><article class="base-card">
   <div class="base-info"><span>#${Number(id.slice(-1))}</span> 已送达</div>
   <div class="order-details">
    <div class="note">备注：[JD9000000000000000000]</div>
    <div class="product-info-header"><div class="header-left"><div class="name">1种商品，共1件</div><span> | 预计收入¥14.36</span><button data-expand="${id}">${expanded.has(id)?'收起':'展开'}</button></div></div>
    ${expanded.has(id)?`<div class="section divider">
     <div class="product"><div class="discount">手撕鸡饭${id.endsWith('3')?'（不切） 默认':id.endsWith('2')?'（切块）（默认）':' 默认'}</div><div class="item-detail"><span class="price">¥38.00</span><span class="name">x1</span><span class="price">¥38.00</span></div></div>
     <div class="fee"><span>打包费</span><span class="price">¥1.00</span></div>
     <div class="fee"><span>商家对顾客的活动补贴</span><span class="price">-¥20.60</span></div></div>
     <div class="section">
     <div class="fee end"><span>商品优惠后金额</span><span class="price">¥18.40</span></div>
     <div class="fee"><span>佣金</span><span class="price">-¥1.04</span></div>
     <div class="fee"><span>配送服务费</span><span class="price">-¥3.00</span></div>
     <div class="income end"><span>预计收入</span><span class="price">¥14.36</span></div></div>`:''}
   </div><div class="order-desc">所属门店：湛江市 ${orderShop} | ${day.slice(5)} 18:54下单 | 订单编号：${id}</div>
   <button class="unsafe">退款</button></article></div>`;
  document.querySelector('main').innerHTML=`<div class="jd-pro-top-menu__right"><button class="selector-trigger">${store}</button></div>
   <div class="filter-box"><div class="item"><div>订单状态</div><button class="is-active">全部</button></div><div class="item"><div>下单时间</div><input value="${day}"><input value="${day}"></div></div>
   <div class="base-cardList"><div class="filter-head-left-num">共${orders.length}单</div>${orders.slice((page-1)*2,page*2).map(card).join('')}
   <ul class="dj-pagination"><li class="dj-pagination-left"><i class="arrow-left"></i></li>${[1,2].map(n=>`<li class="dj-pagination-num ${page===n?'is-active':''}" data-page="${n}">${n}</li>`).join('')}<li class="dj-pagination-left"><i class="arrow-right"></i></li></ul></div>`;
  for(const b of document.querySelectorAll('[data-expand]'))b.onclick=()=>{if(!expanded.has(b.dataset.expand)){expanded.add(b.dataset.expand);window.expandedCount++;setTimeout(render,80)}};
  for(const b of document.querySelectorAll('[data-page]'))b.onclick=()=>{page=Number(b.dataset.page);window.visits.push(page);render()};
  for(const b of document.querySelectorAll('.unsafe'))b.onclick=()=>window.unsafe++;
 }
 window.testStore=name=>{orderShop=name;render()};
 render();
}

async function run({win,qa,handle,views}){
 const js=code=>win.webContents.executeJavaScript(code);
 const wait=async fn=>{
  for(let i=0;i<120;i++){if(await fn())return;await new Promise(r=>setTimeout(r,120))}
  throw Error('京东验收超时：'+await js("document.getElementById('notice').innerText+' '+(document.getElementById('watch-message')?.innerText||'')"));
 };
 await wait(()=>js("!!document.querySelector('[data-platform=jd]')"));
 await js("document.querySelector('[data-platform=jd]').click()");
 await wait(()=>js("!document.getElementById('start-orders').hidden"));
 await js("document.getElementById('address').value="+JSON.stringify(entry)+";document.getElementById('address-form').requestSubmit()");
 const wc=views.get('jd').view.webContents;
 await wait(()=>wc.getURL()===entry&&wc.mainFrame.executeJavaScript("!!document.querySelector('.order-desc')"));
 const scope={platform:'jd',store,day:dayCN()};
 await assert.rejects(handle('orders:start',{...scope,store:'错误门店',confirmed:true}),/门店未匹配/);
 await wc.mainFrame.executeJavaScript("window.testStore('错误分店')");
 await assert.rejects(handle('orders:start',{...scope,confirmed:true}),/其他分店/);
 await wc.mainFrame.executeJavaScript('window.testStore('+JSON.stringify(store)+')');
 await wait(()=>js("!document.getElementById('start-orders').disabled"));
 await js("document.getElementById('start-orders').click()");
 await wait(()=>js("!!document.getElementById('watch-form')"));
 await js("document.getElementById('watch-store').value="+JSON.stringify(store)+";document.getElementById('watch-confirmed').checked=true;document.getElementById('watch-form').requestSubmit()");
 await wait(async()=>(await handle('orders:state',scope)).watch.status==='watching');
 const {summary}=await handle('orders:state',scope);
 assert.equal(summary.total,3);assert.equal(summary.incomeTotal,4308);assert.equal(summary.unmatched,0);
 assert.deepEqual(summary.products.map(p=>[p.name,p.quantity]),[['手撕鸡饭',3]]);
 assert(!summary.orders.some(o=>o.items.some(p=>p.name.endsWith('默认')||p.name.endsWith('（默认）'))));
 assert.deepEqual(await wc.mainFrame.executeJavaScript('window.visits'),[2,1]);
 assert.equal(await wc.mainFrame.executeJavaScript('window.expandedCount'),3);
 assert.equal(await wc.mainFrame.executeJavaScript('window.unsafe'),0);
 assert(!JSON.stringify(summary).includes('9000000000000000000'));
 assert.equal((await handle('orders:state',{...scope,platform:'meituan'})).summary.total,0);
 await handle('orders:cost',{...scope,name:'手撕鸡饭',since:scope.day,value:'10'});
 const file=await handle('orders:export',scope),book=require('xlsx').readFile(file);
 assert.equal(path.basename(path.dirname(file)),'京东外卖');assert(book.Sheets['商品汇总']);
 assert.equal(book.Sheets['商品汇总'].D2.v,30);
 assert.equal((await handle('orders:state',scope)).summary.unknown,0);
 const loginSession=wc.session;
 const originalBranch=(await handle('state',{})).branches.selected;
 const cookie={url:entry,name:'jd_test_login',expirationDate:Math.floor(Date.now()/1000)+86400};
 await loginSession.cookies.set({...cookie,value:'first'});
 await handle('branches:add',{name:'第二测试分店'});
 await handle('platform',{id:'jd'});
 const otherLogin=views.get('jd').view.webContents.session;
 assert.notEqual(otherLogin,loginSession);
 assert.equal((await otherLogin.cookies.get(cookie)).length,0);
 assert.equal((await handle('orders:state',scope)).summary.total,0);
 await assert.rejects(handle('orders:export',scope),/切换到对应门店/);
 await otherLogin.cookies.set({...cookie,value:'second'});
 await handle('branches:select',{id:originalBranch});
 await handle('platform',{id:'jd'});
 assert.equal(views.get('jd').view.webContents.session,loginSession);
 assert.equal((await loginSession.cookies.get(cookie))[0].value,'first');
 assert.equal((await handle('orders:state',scope)).summary.total,3);
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,version:app.getVersion(),jdOrders:3,branchMatched:true,isolatedOrdersAndLogin:true,realAccountsUsed:false},null,2));win.close();
}
module.exports={response,run};
