const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{app}=require('electron'),XLSX=require('xlsx');
const {dayCN,validate}=require('./orders.cjs');
async function run({win,qa,handle,dbFor,branches}){
 const js=s=>win.webContents.executeJavaScript(s),wait=async fn=>{for(let i=0;i<200;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100))}throw Error('品牌隔离验收超时')},day=dayCN();
 await wait(()=>js("!!document.getElementById('branches')"));await js("document.getElementById('branches').click()");
 await js("document.getElementById('brand-name').value='其他食品品牌';document.getElementById('brand-add-form').requestSubmit()");
 await wait(async()=>((await handle('state',{})).branches.brands.length===2)&&await js("!document.getElementById('brand-add').disabled"));
 const brand=(await handle('state',{})).branches.brands.find(b=>b.id!=='default-brand');
 await js('document.getElementById("branch-brand").value='+JSON.stringify(brand.id)+';document.getElementById("branch-name").value="其他品牌测试店";document.getElementById("branch-add-form").requestSubmit()');
 await wait(async()=>((await handle('state',{})).branches.selected!=='default')&&await js("!document.getElementById('branch-picker').disabled"));
 const second=branches.current().id;assert.equal(branches.current().brandId,brand.id);assert.equal((await handle('orders:cost-list',{brandId:brand.id,day})).length,0);
 await handle('orders:cost',{brandId:'default-brand',name:'同名饭',since:day,value:'8.5'});
 for(let i=0;i<44;i++)await handle('orders:cost',{brandId:'default-brand',name:'填充商品'+String(i).padStart(2,'0'),since:day,value:'1'});
 await js("document.getElementById('costs').click()");await wait(()=>js("!!document.getElementById('cost-brand')"));
 assert.equal(await js("document.getElementById('cost-brand').value"),brand.id);assert.equal(await js("document.querySelectorAll('.brand-cost-group[open]').length"),0);
 await js('document.getElementById("cost-name").value="同名饭";document.getElementById("cost-value").value="12";document.getElementById("cost-form").requestSubmit()');
 await wait(async()=>(await handle('orders:cost-list',{brandId:brand.id,day})).some(x=>x.name==='同名饭'&&x.cents===1200));
 assert.equal((await handle('orders:cost-list',{brandId:'default-brand',day})).find(x=>x.name==='同名饭').cents,850);
 await wait(()=>js("!document.getElementById('save-cost').disabled"));
 await js("document.getElementById('cost-brand').value='default-brand';document.getElementById('cost-brand').dispatchEvent(new Event('change'));document.querySelector('[data-cost-group=default-brand]').open=true");
 await wait(()=>js("document.getElementById('cost-brand-list-default-brand').querySelectorAll('tbody tr').length===20"));
 await js("document.getElementById('cost-brand-list-default-brand').querySelector('[data-cost-next]').click()");assert.equal(await js("document.getElementById('cost-brand-list-default-brand').querySelectorAll('tbody tr').length"),20);
 await js("document.getElementById('cost-search').value='填充商品43';document.getElementById('cost-search').dispatchEvent(new Event('input'))");
 await wait(()=>js("document.getElementById('cost-brand-list-default-brand').querySelectorAll('tbody tr').length===1"));
 fs.writeFileSync(path.join(qa,'brand-costs.png'),(await win.webContents.capturePage()).toPNG());
 const platforms=['meituan','taobao','jd'],stores={};
 for(const id of ['default',second]){
  branches.select(id);stores[id]={};
  for(const [i,platform] of platforms.entries()){
   const store=(id==='default'?'默认品牌':'其他品牌')+'测试店-'+platform;stores[id][platform]=store;branches.bindShop(platform,store);
   dbFor(platform).save(store,day,[validate({id:'3300000000000000'+(id==='default'?'1':'2')+'0'+i,day,time:'12:00',complete:true,estimated:2000,products:[{name:'同名饭',quantity:1}]},day)]);
  }
 }
 const files={};
 for(const id of ['default',second]){
  await js('changeBranch("branches:select",{id:'+JSON.stringify(id)+'})');files[id]={};
  for(const platform of platforms){
   const scope={platform,store:stores[id][platform],day},s=await handle('orders:state',scope);assert.equal(s.summary.orders[0].cost,id==='default'?850:1200);
   const file=await handle('orders:export',scope);files[id][platform]=file;
   const book=XLSX.readFile(file),rows=XLSX.utils.sheet_to_json(book.Sheets['整单核算'],{header:1});assert.equal(rows[1][4],id==='default'?8.5:12);assert(book.Sheets['品牌信息']);
  }
 }
 await handle('orders:cost',{brandId:'default-brand',name:'同名饭',since:day,value:'9'});
 await wait(()=>{try{return XLSX.utils.sheet_to_json(XLSX.readFile(files.default.meituan).Sheets['整单核算'],{header:1})[1][4]===9}catch{return false}});
 assert.equal((await handle('orders:state',{platform:'meituan',store:stores[second].meituan,day})).summary.orders[0].cost,1200);
 const partition=branches.partition('meituan');await handle('branches:brand',{id:second,brandId:'default-brand'});assert.equal(branches.partition('meituan'),partition);
 assert.equal((await handle('orders:state',{platform:'meituan',store:stores[second].meituan,day})).summary.orders[0].cost,900);
 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,version:app.getVersion(),brandCreatedInUi:true,branchBrandSelection:true,emptyNewBrand:true,allListsInitiallyCollapsed:true,maxVisibleRows:20,paginationAndSearch:true,sameNameCostsYuan:[8.5,12],platforms:3,exportsIsolated:true,otherBrandEditDoesNotMix:true,reassignKeepsLogin:true,realAccountsUsed:false},null,2));win.close();
}
module.exports={run};
