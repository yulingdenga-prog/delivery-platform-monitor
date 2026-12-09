const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{app}=require('electron'),XLSX=require('xlsx');
const {dayCN}=require('./orders.cjs');
async function run({win,qa,handle,views}){
 const day=dayCN(),store='演示餐厅(示例门店)',scope={platform:'meituan',store,day};
 const names=['烤鸡(一份（约500g）)','番茄炒蛋','凉拌豆腐','清炒时蔬/盒'],text=names.map(n=>n+' x1').join('，');
 const js=s=>win.webContents.executeJavaScript(s),wait=async fn=>{for(let i=0;i<180;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('套餐成本验收超时')};
 await wait(()=>js("!!document.getElementById('orders')"));await handle('platform',{id:'meituan'});
 await wait(()=>views.get('meituan')?.domReady&&!views.get('meituan').loading);
 const wc=views.get('meituan').view.webContents;
 const render=async(id,n=1,broken=false)=>{
  const details=broken?text.replace('清炒时蔬/盒 x1','清炒时蔬/盒 数量未知'):text;
  const html='<div>共 1 单</div><article><div>#'+id+'</div><div>1种商品，共'+4*n+'件 <button>收起</button></div><div class="cart-item_demo"><div class="food-name_demo"><div>示例四人餐</div><div class="food-desc_demo">'+details+'</div></div><div class="food-count_demo"><span>¥'+80*n+'</span><span>x'+n+'</span><span>¥'+80*n+'</span></div></div><div>打包费 <b>¥'+n+'</b></div><div>配送服务费 <b>-¥'+11*n+'</b></div><div>预计收入 <b>¥'+70*n+'</b></div><div>'+day+' 12:00下单 | 订单编号：3300000000000000'+id+'</div></article>';
  await wc.executeJavaScript('document.querySelector("main").innerHTML='+JSON.stringify(html));
 };
 await render(301);await handle('orders:start',{...scope,confirmed:true});
 await wait(async()=>{const s=await handle('orders:state',scope);return s.summary.total===1&&s.audit?.status==='matched'});await handle('orders:stop',{});
 let s=await handle('orders:state',scope);assert.equal(s.summary.orders[0].items[0].name,'示例四人餐');assert.equal(s.summary.orders[0].items[0].components.length,4);assert.equal(s.issues.length,0);
 for(const [i,value] of ['7','5','3','2'].entries())await handle('orders:cost',{...scope,name:names[i],since:day,value});
 await handle('orders:cost',{...scope,name:'示例四人餐',since:day,value:'999'});
 s=await handle('orders:state',scope);assert.equal(s.summary.orders[0].cost,1700);assert.equal(s.summary.orders[0].income,7000);assert.equal(s.summary.orders[0].incomeProfit,5300);assert.equal(s.summary.components.length,4);
 await js("document.getElementById('orders').click()");await wait(()=>js("document.querySelectorAll('.bundle-cost-table tbody tr').length===4"));
 await js("document.querySelector('.bundle-cost-table').scrollIntoView({block:'center'});new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
 fs.writeFileSync(path.join(qa,'bundle-costs.png'),(await win.webContents.capturePage()).toPNG());
 const file=await handle('orders:export',scope),book=XLSX.readFile(file);assert(book.Sheets['套餐成本明细']);
 const rows=XLSX.utils.sheet_to_json(book.Sheets['套餐成本明细'],{header:1});assert.equal(rows[1][2],names[0]);assert.equal(rows[1][5],7);
 await render(302,2);await handle('orders:start',{...scope,replace:true,confirmed:true});await wait(async()=>{const s=await handle('orders:state',scope);return s.summary.orders[0]?.serial===302&&s.audit?.status==='matched'});await handle('orders:stop',{});
 s=await handle('orders:state',scope);assert.equal(s.summary.total,1);assert.equal(s.summary.orders[0].cost,3400);assert(s.summary.components.every(c=>c.quantity===2));
 await render(304,1,true);await handle('orders:start',{...scope,replace:true,confirmed:true});await wait(async()=>{const s=await handle('orders:state',scope);return s.issues.length===1&&s.watch.status==='paused'});
 s=await handle('orders:state',scope);assert.match(s.issues[0].reason,/套餐组成/);assert.equal(s.summary.orders[0].serial,302,'failed replacement must retain prior orders');
 await handle('orders:stop',{});await handle('orders:repair',{...scope,key:s.issues[0].key,row:{...s.issues[0],products:[{name:'示例四人餐',quantity:1,lineTotal:8000,componentText:text}]}});
 await handle('orders:start',{...scope,replace:true,confirmed:true});await wait(async()=>{const s=await handle('orders:state',scope);return s.summary.orders[0]?.serial===304&&s.audit?.status==='matched'});await handle('orders:stop',{});
 s=await handle('orders:state',scope);assert.equal(s.summary.total,1);assert.equal(s.summary.orders[0].cost,1700);assert.equal(s.summary.orders[0].items[0].components.length,4);assert(s.summary.orders[0].manual);
 await js("document.getElementById('costs').click()");await wait(()=>js("document.querySelector('#cost-names option')"));assert(await js('document.getElementById("cost-names").innerText.includes('+JSON.stringify(names[0])+')||[...document.querySelectorAll("#cost-names option")].some(x=>x.value==='+JSON.stringify(names[0])+')'));
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,version:app.getVersion(),screenshotStructure:true,parentKinds:1,containedUnits:4,componentCostsYuan:[7,5,3,2],bundleCostYuan:17,profitYuan:53,twoBundlesCostYuan:34,revenueNotDuplicated:true,missingDetailRejected:true,manualComponentRepair:true,xlsComponentBreakdown:true,realAccountsUsed:false},null,2));win.close();
}
module.exports={run};
