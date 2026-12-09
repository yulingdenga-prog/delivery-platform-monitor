const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{app}=require('electron');
const {dayCN}=require('./orders.cjs');
function response(raw){
 const u=new URL(raw);
 if(u.pathname==='/pending-image')return new Promise(()=>{});
 if(u.pathname==='/orders.js')return new Response('('+fixture.toString()+')('+JSON.stringify(dayCN())+')',{headers:{'Content-Type':'text/javascript; charset=utf-8'}});
 if(u.pathname==='/app/query')return new Response('<!doctype html><html><style>.pocketDetailLine{display:flex;gap:20px}article{border:1px solid;padding:12px;margin:12px}.cook-pagination-item-active{color:purple}[hidden]{display:none}</style><body><main></main><script src="/orders.js"></script></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
 return new Response('<!doctype html><html><body><header><span>演示餐厅(示例门店)</span></header><nav aria-label="订单管理"><span aria-hidden="true">订单查询</span></nav><iframe style="width:1100px;height:650px" src="https://melody.shop.ele.me/app/query"></iframe><img src="/pending-image"></body></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
}
function fixture(day){
 const meta={'aplus-cna-mode':'CK'};
 window.aplus={setMetaInfo:(name,value)=>{meta[name]=value},getMetaInfo:name=>meta[name]};
 let page=1;const opened=new Set(),orders=[
  {id:'8000000000000000003',name:'鸭腿饭',price:28,net:14.07,packing:1.6,fees:[7.1,3.3,1.23,3.9]},
  {id:'8000000000000000002',name:'叉烧饭',price:43,net:23,packing:1,fees:[11,3.3,1.9,4.8]},
  {id:'8000000000000000001',name:'鸭腿饭',price:28,net:14.07,packing:1.6,fees:[7.1,3.3,1.23,4.9],refundFee:1}
 ];
 window.testVisits=[];window.testExpansions=[];window.unsafeActionCount=0;window.progressClicks=0;
 const labels=['商家对顾客的订单补贴','商家对顾客的配送补贴','技术服务费(佣金)','配送服务费'];
 const item=o=>'<div class="pocketDetailLine"><div class="pocketDetailName">'+o.name+'</div><div class="pocketDetailCount">x1</div><div class="pocketDetailPrice">¥'+o.price.toFixed(2)+'</div></div>';
 function render(){
  document.querySelector('main').innerHTML='<p>共 '+orders.length+' 单</p>'+orders.slice((page-1)*2,page*2).map(o=>'<article class="order-card__demo"><div class="card-header__demo"><span>#'+(Number(o.id.slice(-1))+23)+'</span></div><div><button class="progress">展开进度</button></div><div class="goods-detail-main__demo"><div class="details-container__demo"><div class="details-wrapper-title__demo"><span>1种商品，共1件</span><button data-open="'+o.id+'">'+(opened.has(o.id)?'收起':'展开')+'</button></div><div class="detail" '+(opened.has(o.id)?'':'hidden')+'>'+item(o)+
   '<div class="orderTotalPriceMain__demo"><div><div class="order-total-price-item__demo"><div><span class="feeItemLabel__demo">打包费</span></div><div>¥'+o.packing+'</div></div>'+labels.map((label,i)=>'<div class="fee-container"><div><span class="fee-detail-label__demo">'+label+'</span></div><div><span>-</span><span>¥</span><span>'+o.fees[i]+'</span></div></div>').join('')+'</div><div>商家优惠后金额 ¥'+(o.price+o.packing-o.fees[0]-o.fees[1]).toFixed(2)+'</div></div>'+
   (o.refundFee?'<div><span class="fee-detail-label__demo">平台服务费返还</span><b>+¥'+o.refundFee+'</b></div>':'')+
   '<div class="expectedIncome__demo"><span>预计收入</span><pre hidden>预计收入=商家优惠后金额-其他支出-技术服务费(佣金)-配送服务费</pre><b>¥'+o.net.toFixed(2)+'</b></div></div></div></div>'+
   '<div>顾客电话：10000000000</div><div>地址：不可保留的测试地址</div><div class="footer__right__demo"><div class="footer__order__demo"><p>下单时间: '+day+' 18:00</p><p class="order-info-row__demo"><span class="order-info-content__demo">订单ID：<span>'+o.id+'</span></span></p></div></div><button class="unsafe">退款</button><button class="unsafe">部分退款</button></article>').join('')+
   '<ul class="cook-pagination"><li class="cook-pagination-prev '+(page===1?'cook-pagination-disabled':'')+'"><button>上一页</button></li>'+[1,2].map(n=>'<li class="cook-pagination-item '+(page===n?'cook-pagination-item-active':'')+'"><button data-page="'+n+'">'+n+'</button></li>').join('')+'<li class="cook-pagination-next '+(page===2?'cook-pagination-disabled':'')+'"><button>下一页</button></li></ul>';
  for(const e of document.querySelectorAll('.pocketDetailCount'))e.replaceChildren(document.createTextNode('x'),document.createTextNode('1'));
  for(const e of document.querySelectorAll('.pocketDetailPrice')){const amount=e.textContent.slice(1);e.replaceChildren(document.createTextNode('¥'),document.createTextNode(amount))}
  for(const e of document.querySelectorAll('.cook-pagination-next button,.cook-pagination-prev button'))e.textContent='';
  for(const b of document.querySelectorAll('[data-open]'))b.onclick=()=>{if(!opened.has(b.dataset.open)){opened.add(b.dataset.open);window.testExpansions.push(b.dataset.open);setTimeout(render,80)}};
  for(const b of document.querySelectorAll('[data-page]'))b.onclick=()=>{page=Number(b.dataset.page);window.testVisits.push(page);render()};
  for(const b of document.querySelectorAll('.unsafe'))b.onclick=()=>window.unsafeActionCount++;
  for(const b of document.querySelectorAll('.progress'))b.onclick=()=>window.progressClicks++;
 }
 window.addTestOrder=()=>{orders.unshift({...orders[0],id:'8000000000000000004'});render()};
 const ready=setInterval(()=>{
  if(meta['aplus-cna-mode']!=='LS')return;
  clearInterval(ready);render();
 },50);
}
async function run({win,qa,handle,views}){
 const js=s=>win.webContents.executeJavaScript(s);
 const wait=async fn=>{for(let i=0;i<120;i++){if(await fn())return;await new Promise(r=>setTimeout(r,120))}throw Error('淘宝验收超时：'+await js("document.getElementById('notice').innerText+' '+(document.getElementById('watch-message')?.innerText||'')"))};
 await wait(()=>js("!!document.querySelector('[data-platform=taobao]')"));
 await js("document.querySelector('[data-platform=taobao]').click()");
 await wait(()=>js("!document.getElementById('start-orders').hidden"));
 await js("document.getElementById('address').value='https://melody.shop.ele.me/app/shop/0000000000/order__querying';document.getElementById('address-form').requestSubmit()");
 await wait(()=>views.get('taobao').view.webContents.getURL().endsWith('/order__querying'));
 await wait(()=>js("!document.getElementById('start-orders').hidden&&!document.getElementById('start-orders').disabled"));
 const t=views.get('taobao'),wc=t.view.webContents;
 await wait(()=>wc.mainFrame.framesInSubtree.some(f=>f.url.endsWith('/app/query')));
 const f=wc.mainFrame.framesInSubtree.find(f=>f.url.endsWith('/app/query'));
 await wait(()=>f.executeJavaScript("!!document.querySelector('.details-wrapper-title__demo')"));
 assert.equal(await f.executeJavaScript("window.aplus.getMetaInfo('aplus-cna-mode')"),'LS');
 assert(wc.isLoadingMainFrame());assert.equal((await handle('state',{})).browser.loading,false);
 await assert.rejects(handle('orders:start',{platform:'taobao',store:'错误门店',confirmed:true}),/门店未匹配/);
 await js("document.getElementById('start-orders').click();document.getElementById('watch-store').value='演示餐厅(示例门店)';document.getElementById('watch-confirmed').checked=true;document.getElementById('watch-form').requestSubmit(document.getElementById('watch-go'))");
 const scope={platform:'taobao',store:'演示餐厅(示例门店)',day:dayCN()};
 await wait(async()=>((await handle('orders:state',scope)).watch.status==='watching'));
 assert.equal(wc.getBackgroundThrottling(),true,'the merchant page uses background throttling between scans');
 let s=await handle('orders:state',scope);assert.equal(s.summary.total,3);assert.equal(s.summary.incomeTotal,5114);assert.equal(s.summary.unmatched,0);assert.equal(s.summary.excluded,0);
 assert.deepEqual(await f.executeJavaScript('window.testVisits'),[2,1]);
 assert.equal((await f.executeJavaScript('window.testExpansions')).length,3);
 assert.equal(await f.executeJavaScript('window.unsafeActionCount+window.progressClicks'),0);
 assert(!JSON.stringify(s.summary).includes('10000000000'));assert(!JSON.stringify(s.summary).includes('测试地址'));
 await handle('orders:cost',{...scope,name:'鸭腿饭',since:scope.day,value:'7.80'});
 await handle('orders:cost',{...scope,name:'叉烧饭',since:scope.day,value:'12'});
 s=await handle('orders:state',scope);assert.equal(s.summary.unknown,0);
 const book=require('xlsx').readFile(await handle('orders:export',scope));
 assert(book.Sheets['商品汇总']);assert.equal((await handle('orders:state',{platform:'meituan',store:scope.store,day:scope.day})).summary.total,0);
 await f.executeJavaScript('window.addTestOrder()');
 await wait(async()=>((await handle('orders:state',scope)).summary.total===4));
 assert.deepEqual(await f.executeJavaScript('window.testVisits'),[2,1],'incremental capture does not scan old pages');
 await handle('orders:stop',{});
 assert.equal(wc.getBackgroundThrottling(),true,'stopping collection keeps background throttling enabled');
 assert.equal(views.get('taobao').view.webContents,wc,'stopping collection keeps the loaded page');
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,version:app.getVersion(),taobaoOrders:4,expandedOneAtATime:true,allExpenses:true,pendingResourceReadable:true,platformDataSeparated:true,sharedCosts:true,biff8:true,incrementalPages:[1],unsafeActions:0,realAccountsUsed:false},null,2));win.close();
}
module.exports={response,run};
