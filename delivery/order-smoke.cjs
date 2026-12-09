const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{app}=require('electron');
const {dayCN}=require('./orders.cjs');
const fixture='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>模拟美团全部订单</title><style>header{height:50px;position:sticky;top:0;background:white}article{margin:25px;border:1px solid #ddd;padding:12px}.cart-item_demo{display:flex;justify-content:space-between}.food-count_demo span{display:inline;padding:0 12px}.page-active{background:#222;color:white}</style><body><header><span>演示餐厅(示例门店)</span><nav>全部订单</nav></header><main></main><script src="/fixture.js"></script></body></html>';
function makeFixture(day){
 const list=[
  {id:'3300000000000000101',time:'13:22',items:[['叉烧饭',2]],actual:'30.00',estimated:'28.00',status:'已送达'},
  {id:'3300000000000000102',time:'12:01',items:[['叉烧饭',1,43],['鸡翅饭',1,25]],estimated:'52.84',fees:true},
  {id:'3300000000000000103',time:'10:08',items:[['鸡翅饭',2]],estimated:'14.96'}
 ];
 let page=1;
 window.fixtureVisits=[];
 function render(){
  const pages=Math.ceil(list.length/2);
  document.querySelector('main').innerHTML='<div>共 <span>'+list.length+'</span> 单</div>'+list.slice((page-1)*2,page*2).map(o=>`<article>
   <div class="daily-number">#${Number(o.id.slice(-3))}</div><p>顾客电话：10000000000</p><p>收货地址：示例隐私地址</p><div>${o.status||''}</div><div><span>${o.items.length}种商品，共${o.items.reduce((a,x)=>a+x[1],0)}件</span></div>
   ${o.items.map(([name,n,total],i)=>`<div class="cart-item_demo"><span class="food-name_demo">折 <span>${name}</span></span><div class="food-count_demo"><span>¥32.00</span><span>${o.incomplete&&i===0?'数量缺失':'x'+n}</span><span>¥${total||29.9}</span></div></div>`).join('')}
   ${o.fees?'<div>打包费 <b>¥2.0</b></div><div>商家给顾客的订单优惠 <b>-￥0.0</b></div><div>佣金 <b>-￥4.28</b></div><div>商家给顾客的配送补贴 <b>-￥3.2</b></div><div>配送服务费 <span>长途配送、难度加大</span><b>-￥9.68</b></div>':''}
   ${o.feeMarkup||''}
   ${o.actual?'<div>实收金额 <b>¥ '+o.actual+'</b></div>':''}
   ${o.estimated?'<div>预计收入 <b>¥ '+o.estimated+'</b></div>':''}
   <p>${day} ${o.time}下单 ｜ 订单编号： <span>${o.id}</span></p><button onclick="throw new Error('不可点退款')">退款</button>
   </article>`).join('')+`<div class="pagination"><button class="prev" ${page===1?'disabled':''}>上一页</button>${Array.from({length:pages},(_,i)=>`<button data-page="${i+1}" class="${page===i+1?'page-active':''}">${i+1}</button>`).join('')}<button class="next">下一页</button></div>`;
  document.querySelectorAll('[data-page]').forEach(x=>x.onclick=()=>{page=Number(x.dataset.page);window.fixtureVisits.push(page);render()});
 }
 window.addFixtureOrder=()=>{list.unshift({id:'3300000000000000104',time:'14:35',items:[['叉烧饭',1]],estimated:'18.00'});render()};
 window.incompleteFixtureOrder=()=>{list[1].incomplete=true;render()};
 window.showFeeFixture=(extra=false)=>{
  list.splice(0,list.length,{id:'3300000000000000201',time:'11:17',items:[['单人套餐',1,21.9],['单点白米饭',1,3],['叉烧酱',1,.5],['烤鸡翅',1,8.8]],estimated:extra?'24.78':'24.88',
   feeMarkup:'<div>打包费 <b>￥1.50</b></div><div>商家给顾客的订单优惠 <b>-￥0.00</b></div><div>佣金 -￥2.07</div><div>商家给顾客的配送补贴 <b>-￥3.20</b></div><div>配送服务费 <span>长途配送、难度加大</span><b><span>-</span><span>￥5.55</span></b></div>'+(extra?'<div>其他服务费 <b>-￥0.10</b></div>':'')});
  page=1;render();
 };
 window.replaceFixtureOrders=()=>{
  list.splice(0,list.length,
   {id:'3300000000000000105',time:'14:50',items:[['鸡翅饭',2]],estimated:'24.00'},
   {id:'3300000000000000106',time:'14:40',items:[['叉烧饭',1]],estimated:'19.00'},
   {id:'3300000000000000107',time:'12:20',items:[['鸡翅饭',1]],estimated:'12.00'});
  window.fixtureVisits=[];page=1;render();
 };
 render();
}
const fixtureJS='('+makeFixture.toString()+')('+JSON.stringify(dayCN())+')';
async function run({win,qa,orderDb}){
 const wc=win.webContents,js=code=>wc.executeJavaScript(code).catch(e=>{throw Error('页面测试执行失败：'+code.slice(0,200)+'；'+(e?.message||String(e)))});
 const wait=async check=>{for(let i=0;i<85;i++){if(await check())return;await new Promise(r=>setTimeout(r,130))}throw Error('等待超时：'+(await js("document.getElementById('notice').innerText+' '+(document.getElementById('watch-message')?.innerText||'')")))};
 const day=dayCN(),store='演示餐厅(示例门店)';
 const invoke=async(a,x)=>{const r=await js('window.delivery.call('+JSON.stringify(a)+','+JSON.stringify(x||{})+')');assert(r.ok,r.error);return r.data};
 await wait(()=>js("!!document.querySelector('[data-platform=meituan]')"));
 await js("document.querySelector('[data-platform=meituan]').click()");
 await wait(()=>js("document.getElementById('address').value.includes('fixture.waimaie.meituan.com')&&!document.getElementById('start-orders').disabled"));
 const orderWindow=require('electron').webContents.getAllWebContents().find(w=>w.getURL().startsWith('https://fixture.waimaie.meituan.com'));
 // Let the hidden test window deliver viewport changes as a visible window would.
 orderWindow.setBackgroundThrottling(false);
 const merchantView=win.contentView.children.find(view=>view.webContents===orderWindow);
 const [width,height]=win.getContentSize();
 const fillsWindow=left=>{const bounds=merchantView.getBounds();return bounds.x===left&&bounds.y===0&&bounds.width===width-left&&bounds.height===height};
 await wait(()=>fillsWindow(24));
 assert(await js("document.getElementById('workspace-header').hidden&&document.getElementById('browser').children.length===1&&!!document.getElementById('start-orders').closest('#sidebar')"));
 const moveAcrossSidebar=type=>js(`document.getElementById('sidebar').dispatchEvent(new PointerEvent('${type}',{pointerType:'mouse'}))`);
 await moveAcrossSidebar('pointerenter');
 await wait(()=>fillsWindow(208));
 assert(await js("!document.getElementById('sidebar-controls').hidden&&document.getElementById('start-orders').getBoundingClientRect().width>0"));
 await moveAcrossSidebar('pointerleave');
 await wait(()=>fillsWindow(24));
 await moveAcrossSidebar('pointerenter');
 await wait(()=>fillsWindow(208));
 orderWindow.sendInputEvent({type:'mouseMove',x:160,y:100});
 await wait(()=>fillsWindow(24));
 await moveAcrossSidebar('pointerenter');
 await js("document.getElementById('sidebar-pin').click()");
 await wait(()=>fillsWindow(208));
 await moveAcrossSidebar('pointerleave');
 assert(fillsWindow(208));
 assert.equal(await js("localStorage.getItem('sidebarPinned')"),'true');
 await wait(async()=>Math.abs(await orderWindow.executeJavaScript('innerWidth')-(width-208))<=2);
 try{fs.writeFileSync(path.join(qa,'侧栏固定.png'),(await wc.capturePage()).toPNG())}catch{}
 await js("document.getElementById('sidebar-pin').click()");
 await moveAcrossSidebar('pointerleave');
 await wait(()=>fillsWindow(24));
 await wait(async()=>Math.abs(await orderWindow.executeJavaScript('innerWidth')-(width-24))<=2);
 orderWindow.setBackgroundThrottling(true);
 assert.equal(wc.getWebRTCIPHandlingPolicy(),'disable_non_proxied_udp');
 assert.equal(orderWindow.getWebRTCIPHandlingPolicy(),'disable_non_proxied_udp');
 assert.equal(new URL(orderWindow.getURL()).hash,'#/new_fe/business#/index');
 assert.equal(new URL(orderWindow.getURL()).search,'');
 assert.equal(await js("document.getElementById('login')===null"),true);
 await js("document.getElementById('start-orders').click()");
 await wait(()=>js("!!document.getElementById('watch-form')"));
 await invoke('orders:start',{store,day,confirmed:true});await js("document.getElementById('orders').click()");
 await wait(()=>orderDb.head(store,day)==='3300000000000000101');
 let state=await invoke('orders:state',{store,day});assert.equal(state.summary.total,3);assert.equal(state.summary.actualOrders,1);
 assert.deepEqual(await orderWindow.executeJavaScript('window.fixtureVisits'),[2,1]);
 await orderWindow.executeJavaScript('window.addFixtureOrder()');
 await wait(()=>orderDb.head(store,day)==='3300000000000000104');
 assert.deepEqual(await orderWindow.executeJavaScript('window.fixtureVisits'),[2,1],'new order on head must not rescan old page');
 await invoke('orders:stop');
 await wait(()=>js("document.getElementById('order-tables').innerText.includes('成本库未找到「叉烧饭」')"));
 assert(await js("document.querySelector('.orders-table').innerText.includes('美团订单状态')&&document.querySelector('.orders-table').innerText.includes('已送达')&&document.querySelector('.orders-table').innerText.includes('分摊已对齐')&&document.querySelector('.orders-table').innerText.includes('成本待补齐')"));
 await invoke('orders:cost',{name:'叉烧饭',since:day,value:'8.50',store,day});
 await invoke('orders:cost',{name:'鸡翅饭',since:day,value:'6.00',store,day});
 state=await invoke('orders:state',{store,day});
 assert.equal(state.summary.total,4);
 const single=state.summary.orders.find(o=>o.id.endsWith('101')),mixed=state.summary.orders.find(o=>o.id.endsWith('102')),estimated=state.summary.orders.find(o=>o.id.endsWith('103'));
 assert.equal(single.profit,1300);assert.equal(mixed.cost,1450);assert.equal(mixed.profit,null);assert.equal(mixed.estimatedProfit,3834);
 assert.equal(single.income,2800);assert.equal(single.incomeProfit,1100);assert.equal(single.actual,3000);
 assert.deepEqual(mixed.items.map(p=>[p.packing,p.expense,p.net]),[[126,1085,3341],[74,631,1943]]);
 assert.equal(estimated.actual,null);assert.equal(estimated.estimatedProfit,296);
 assert.equal(state.summary.products.find(p=>p.name==='叉烧饭').quantity,4);
 assert.equal(state.summary.products.find(p=>p.name==='叉烧饭').income,7941);
 assert.equal(state.summary.products.find(p=>p.name==='叉烧饭').incomeProfit,4541);
 assert.equal(state.summary.products.find(p=>p.name==='叉烧饭').unitProfit,1135.25);
 await wait(()=>js("document.getElementById('order-tables').innerText.includes('79.41')&&document.getElementById('order-tables').innerText.includes('45.41')"));
 await js("document.getElementById('sidebar-toggle').click();document.getElementById('sidebar-pin').click()");
 fs.writeFileSync(path.join(qa,'订单与毛利.png'),(await wc.capturePage()).toPNG());
 const folder=path.join(app.getPath('userData'),'订单表','美团外卖');let workbookPath;
 await wait(()=>{if(!fs.existsSync(folder))return false;const f=fs.readdirSync(folder).find(x=>x.endsWith('.xls'));if(!f)return false;workbookPath=path.join(folder,f);return true});
 const bytes=fs.readFileSync(workbookPath);
 assert.equal(bytes.subarray(0,8).toString('hex'),'d0cf11e0a1b11ae1');
 const XLSX=require('xlsx'),book=XLSX.read(bytes,{type:'buffer'}),data=XLSX.utils.sheet_to_json(book.Sheets['整单核算'],{header:1});
 assert(data.some(r=>r[0]===mixed.label&&r[3]===52.84&&r[4]===14.5&&r[5]===38.34&&r[6]==='预计收入'));
 assert(data.some(r=>r[0]===single.label&&r[3]===28&&r[5]===11&&r[8]===30));
 const productSheet=XLSX.utils.sheet_to_json(book.Sheets['商品汇总'],{header:1});
 assert(productSheet.some(r=>r[0]==='叉烧饭'&&r[2]===79.41&&r[4]===45.41));
 const itemSheet=XLSX.utils.sheet_to_json(book.Sheets['商品分摊明细'],{header:1});
 assert(itemSheet.some(r=>r[0]===mixed.label&&r[6]===33.41&&r[7]==='预计收入'));
 assert(itemSheet.some(r=>r[0]===mixed.label&&r[6]===19.43&&r[7]==='预计收入'));
 assert(!JSON.stringify(data).includes('10000000000'));
 await js("document.getElementById('costs').click()");
 await wait(()=>js("!!document.querySelector('#cost-data .brand-cost-group')"));
 await js("document.querySelector('#cost-data .brand-cost-group').open=true");
 await wait(()=>js("document.getElementById('cost-data').innerText.includes('叉烧饭')"));
 await js("document.getElementById('cost-search').value='鸡翅';document.getElementById('cost-search').dispatchEvent(new Event('input'))");
 await wait(()=>js("document.getElementById('cost-data').innerText.includes('鸡翅饭')&&!document.getElementById('cost-data').innerText.includes('叉烧饭')"));
 await js("document.querySelector('#cost-data [data-pick-cost]').click();document.getElementById('cost-value').value='6.25';document.getElementById('cost-since').value="+JSON.stringify(day)+";document.getElementById('cost-form').requestSubmit(document.getElementById('save-cost'))");
 await wait(()=>js("document.getElementById('cost-data').innerText.includes('6.25')"));
 const {domScript}=require('./order-dom.cjs'),{validate}=require('./orders.cjs');
 for(const extra of [false,true]){
  await orderWindow.executeJavaScript('window.showFeeFixture('+extra+')');
  const parsed=await orderWindow.executeJavaScript(domScript('read',{store,day}));
  assert.equal(parsed.rows[0].expenses,extra?1092:1082,'all expense rows including annotated and additional fees must be counted once');
  assert.equal(parsed.rows[0].packaging,150);
  assert.deepEqual(parsed.rows[0].feeIssues,[]);
  const order=validate(parsed.rows[0],day);
  assert.equal(order.products.reduce((sum,p)=>sum+p.net,0),extra?2478:2488);
 }
 await orderWindow.executeJavaScript('window.replaceFixtureOrders()');
 await js("document.getElementById('orders').click()");
 await wait(()=>js("!document.getElementById('rescan-orders').disabled"));
 await js("document.getElementById('rescan-orders').click()");
 assert(await js("document.getElementById('watch-form').innerText.includes('开始重新采集')"));
 await js("document.getElementById('watch-confirmed').checked=true;document.getElementById('watch-form').requestSubmit(document.getElementById('watch-go'))");
 await wait(()=>orderDb.head(store,day)==='3300000000000000105');
 assert.deepEqual(await orderWindow.executeJavaScript('window.fixtureVisits'),[2,1]);
 state=await invoke('orders:state',{store,day});
 assert.deepEqual(state.summary.orders.map(o=>o.id),['3300000000000000107','3300000000000000106','3300000000000000105']);
 assert.equal(state.summary.products.find(p=>p.name==='鸡翅饭').cost,1875);
 assert.equal(state.summary.products.find(p=>p.name==='鸡翅饭').incomeProfit,1725);
 assert.equal(state.summary.products.find(p=>p.name==='鸡翅饭').unitProfit,575);
 await wait(()=>js("document.getElementById('order-tables')?.innerText.includes('3 笔已采订单')&&document.getElementById('order-tables').innerText.includes('17.25')"));
 await wait(()=>{
  const newBook=XLSX.readFile(workbookPath),newRows=XLSX.utils.sheet_to_json(newBook.Sheets['整单核算'],{header:1});
  return newRows.filter(r=>/^美团第\d+单$/.test(String(r[0]))).map(r=>r[0]).join(',')==='美团第107单,美团第106单,美团第105单';
 });
 const finalBook=XLSX.readFile(workbookPath),finalProducts=XLSX.utils.sheet_to_json(finalBook.Sheets['商品汇总']);
 assert.equal(finalProducts.find(p=>p['商品名称']==='鸡翅饭')['单个商品毛利（元）'],5.75);
 const totals=finalProducts.find(p=>p['商品名称']==='合计结果');
 assert.equal(totals['今日售出数量总计'],4);
 assert.equal(totals['实收金额（元）'],55);
 assert.equal(totals['该商品总实际成本（元）'],27.25);
 assert.equal(totals['商品毛利（元）'],27.75);
 assert.equal(totals['毛利率'],27.75/55);
 assert.equal(totals['单个商品毛利（元）'],6.9375);
 assert(await js("document.querySelector('.product-table').innerText.includes('单个商品毛利')&&document.querySelector('.product-table').innerText.includes('5.75')"));
 const originalBranch=(await invoke('state')).branches.selected,originalSession=orderWindow.session;
 const url='https://fixture.waimaie.meituan.com/',expires=Math.floor(Date.now()/1000)+86400;
 await originalSession.cookies.set({url,name:'qa_branch_login',value:'original',expirationDate:expires});
 await js("document.getElementById('branches').click();document.getElementById('branch-name').value='验收二分店';document.getElementById('branch-add-form').requestSubmit(document.getElementById('branch-add'))");
 await wait(async()=>((await invoke('state')).branches.branches.length===2)&&await js("!document.getElementById('branch-picker').disabled"));
 const branchState=(await invoke('state')).branches,secondBranch=branchState.selected;
 const findOrderWindow=()=>require('electron').webContents.getAllWebContents().find(w=>w.getURL().startsWith(url));
 await invoke('platform',{id:'meituan'});
 await wait(()=>{const w=findOrderWindow();return w&&w.session!==originalSession&&!w.isLoading()});
 const secondWindow=findOrderWindow(),secondSession=secondWindow.session;
 assert.equal((await secondSession.cookies.get({url,name:'qa_branch_login'})).length,0);
 await secondSession.cookies.set({url,name:'qa_branch_login',value:'second',expirationDate:expires});
 assert.equal((await invoke('orders:state')).store,'','new branch must not show the previous shop orders');
 const selectBranch=async id=>{
  await js("document.getElementById('branch-picker').value="+JSON.stringify(id)+";document.getElementById('branch-picker').dispatchEvent(new Event('change'))");
  await wait(async()=>((await invoke('state')).branches.selected===id)&&await js("!document.getElementById('branch-picker').disabled"));
  await invoke('platform',{id:'meituan'});
 };
 await selectBranch(originalBranch);
 await wait(()=>findOrderWindow()?.session===originalSession&&!findOrderWindow().isLoading());
 assert.equal((await originalSession.cookies.get({url,name:'qa_branch_login'}))[0].value,'original');
 await selectBranch(secondBranch);
 await wait(()=>findOrderWindow()?.session===secondSession&&!findOrderWindow().isLoading());
 assert.equal((await secondSession.cookies.get({url,name:'qa_branch_login'}))[0].value,'second');
 assert.equal(require('electron').webContents.getAllWebContents().filter(w=>w.getURL().startsWith(url)).length,1);
 const {Branches}=require('./branches.cjs'),restored=new Branches(path.join(app.getPath('userData'),'门店配置.json'));
 assert.equal(restored.current().id,secondBranch);
 assert.equal(restored.partition('meituan'),'persist:delivery-monitor-'+secondBranch+'-meituan');
 await require('./browser-smoke.cjs').run({win,invoke,wait});
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,version:app.getVersion(),pages:[1,2],incrementalPages:[1],orders:4,rescan:true,replacedOrders:3,allFeeRows:true,screenshotExpensesYuan:10.82,branchCookiesIsolated:true,branchCookiesRetained:true,oneActiveBranchBrowser:true,retainedPrivateDetails:false,actualAndEstimateSeparated:true,expectedItemRevenueYuan:[33.41,19.43],autoExport:true,biff8:true,fullHeightMerchantPage:true,collapsedSidebarWidth:24,expandedSidebarWidth:208,sidebarPinVerified:true,realAccountsUsed:false},null,2));win.close();
}
module.exports={fixture,fixtureJS,run};
