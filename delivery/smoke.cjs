const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{app}=require('electron');
const XLSX=require('xlsx');
const {validate}=require('./orders.cjs');
const {OrderFiles}=require('./order-files.cjs');
const fixture='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>模拟商家后台</title><h1>模拟商家后台</h1></html>';

async function run({win,handle,qa,dbFor}){
 const js=code=>win.webContents.executeJavaScript(code);
 const wait=async check=>{
  for(let i=0;i<100;i++){if(await check())return;await new Promise(r=>setTimeout(r,100))}
  throw Error('界面状态等待超时：'+await js("document.getElementById('notice').innerText+' '+document.getElementById('workspace').innerText.slice(0,320)"));
 };
 const day='2026-11-04',store='演示餐厅',scope={day,store};
 function seed(platform,id,name,estimated,status='已完成',orderDay=day){
  const row=validate({id,day:orderDay,time:'19:30',complete:true,status,estimated,packaging:0,expenses:0,products:[{name,quantity:1,lineTotal:estimated}]},orderDay);
  assert(row);
  dbFor(platform).save(store,orderDay,[row]);
 }
 seed('meituan','3300000000000000011','叉烧饭',2000);
 seed('meituan','3300000000000000012','叉烧饭',1000,'已退款');
 seed('taobao','8300000000000000011','未知成本套餐',1400);
 seed('meituan','3300000000000000013','叉烧饭',1200,'已完成','2026-11-03');
 dbFor('meituan').setCost('叉烧饭','2026-11-03',750);

 await wait(()=>js("document.querySelectorAll('#sidebar [data-platform]').length===3&&!!document.getElementById('welcome-batch')"));
 assert.equal(await js("document.querySelectorAll('#workspace [data-start], #workspace .platform-card').length"),0);
 assert(await js("!document.getElementById('collection')&&!document.getElementById('capture')"));
 await handle('orders:export',{...scope,platform:'meituan',day:'2026-11-03'});
 const original=await handle('orders:export',{...scope,platform:'meituan'});
 const before=(await handle('reports:list',{})).files.find(f=>f.day===day);

 await js("document.getElementById('settings').click()");
 await wait(()=>js("!document.getElementById('choose-directory').disabled"));
 await js("document.getElementById('choose-directory').click()");
 await wait(()=>js("document.getElementById('save-directory').innerText.includes('自选表格目录')"));
 const {directory}=await handle('settings:get',{});
 assert.equal(new OrderFiles(app.getPath('userData')).directory,directory);
 const taobaoFile=await handle('orders:export',{...scope,platform:'taobao'});
 assert.equal(path.dirname(taobaoFile),path.join(directory,'淘宝闪购'));
 assert.equal(await handle('orders:folder',{platform:'taobao'}),path.join(directory,'淘宝闪购'));
 assert(fs.existsSync(original));

 await js("document.getElementById('report').click()");
 await wait(()=>js("document.querySelectorAll('.report-file').length===2"));
 assert(await js("document.querySelector('.report-meta').innerText.includes('生成于')"));
 await js("document.querySelector('.report-file summary').click()");
 await wait(()=>js("document.querySelector('.report-preview table')?.innerText.includes('商品名称')"));
 await js("const select=document.querySelector('.report-preview select');select.value='整单核算';select.dispatchEvent(new Event('change'))");
 await wait(()=>js("document.querySelector('.report-preview table')?.innerText.includes('平台订单')"));
 await js("document.querySelector('.report-file summary').click()");
 await wait(()=>js("!document.querySelector('.report-file details').open"));

 await js("for(const input of document.querySelectorAll('.report-file input'))input.click();document.getElementById('report-export').click()");
 await wait(()=>js("document.getElementById('notice').innerText.startsWith('已导出 ')" ));
 const summaries=fs.readdirSync(path.join(directory,'汇总'));
 assert.equal(summaries.length,1);
 const merged=path.join(directory,'汇总',summaries[0]),book=XLSX.readFile(merged);
 assert.equal(book.SheetNames.length,13);
 assert(book.SheetNames.some(name=>name.endsWith('淘宝闪购-商品汇总')));
 assert(book.SheetNames.some(name=>name.endsWith('美团外卖-整单核算')));
 const rows=XLSX.utils.sheet_to_json(book.Sheets['汇总'],{header:1});
 const total=rows.find(row=>row[2]==='已选合计');
 assert.equal(total[3],3);assert.equal(total[4],1);assert.equal(total[5],34);
 assert.equal(total[6],7.5);assert.equal(total[7],12.5);assert.equal(total[8],undefined);
 assert(total[9].includes('显示已知部分'));
 assert.match(summaries[0],/2026-11-04.*外卖汇总.*\.xls$/);
 const current=(await handle('reports:list',{})).files;
 await assert.rejects(handle('reports:export',{ids:[before.id,current.find(f=>f.day!==day).id]}),/同一天/);
 await js("document.getElementById('sidebar-toggle').click();document.getElementById('sidebar-pin').click()");
 await js("window.sampleReport=[...document.querySelectorAll('.report-file')].find(row=>row.querySelector('.pill').textContent==='美团外卖');window.sampleReport.querySelector('summary').click()");
 await wait(()=>js("window.sampleReport.querySelector('.report-preview table')?.innerText.includes('商品名称')"));
 fs.writeFileSync(path.join(qa,'每日汇总.png'),(await win.webContents.capturePage()).toPNG());
 await js("window.sampleReport.querySelector('summary').click()");

 // Regenerating an XLS publishes the same workbook event used by background collection.
 for(let i=20;i<56;i++)seed('meituan','33000000000000000'+i,'叉烧饭',2000);
 const newMeituan=await handle('orders:export',{...scope,platform:'meituan'});
 assert.equal(path.dirname(newMeituan),path.join(directory,'美团外卖'));
 assert.equal((await handle('reports:list',{})).files.filter(f=>f.day===day).length,2);
 await assert.rejects(handle('reports:preview',{id:before.id}),/表格已更新/);
 await js(`window.previewRow=[...document.querySelectorAll('.report-file')].find(row=>row.querySelector('.pill').textContent==='美团外卖');
  window.previewRow.querySelector('summary').click()`);
 await wait(()=>js("!!window.previewRow.querySelector('.report-preview select')"));
 await js(`var sheetPicker=window.previewRow.querySelector('.report-preview select');sheetPicker.value='整单核算';sheetPicker.dispatchEvent(new Event('change'))`);
 await wait(()=>js("window.previewRow.querySelector('[data-next]')?.disabled===false"));
 await js("window.previewRow.querySelector('[data-next]').click()");
 await wait(()=>js("window.previewRow.querySelector('[data-prev]')?.disabled===false"));
 await js("window.previousPreview=window.previewRow.querySelector('table')");
 seed('meituan','3300000000000000011','叉烧饭',4321);
 await handle('orders:export',{...scope,platform:'meituan'});
 await wait(()=>js("window.previewRow.isConnected&&window.previewRow.querySelector('table')!==window.previousPreview&&window.previewRow.querySelector('table')?.innerText.includes('43.21')"));
 assert(await js(`window.previewRow.querySelector('details').open&&window.previewRow.querySelector('select').value==='整单核算'&&!window.previewRow.querySelector('[data-prev]').disabled`));
 await js("window.previousPreview=window.previewRow.querySelector('table')");
 seed('taobao','8300000000000000011','淘宝更新验收',1400);
 await handle('orders:export',{...scope,platform:'taobao'});
 await js(`var taobaoRow=[...document.querySelectorAll('.report-file')].find(row=>row.querySelector('.pill').textContent==='淘宝闪购');taobaoRow.querySelector('summary').click()`);
 await wait(()=>js("taobaoRow.querySelector('table')?.innerText.includes('淘宝更新验收')"));
 assert(await js("window.previewRow.querySelector('details').open&&window.previewRow.querySelector('table')===window.previousPreview"));
 await js("window.previewRow.querySelector('summary').click()");
 await handle('orders:export',{...scope,platform:'meituan'});
 assert(await js("window.previewRow.isConnected&&!window.previewRow.querySelector('details').open"));
 await handle('branches:add',{name:'另一家验收门店'});
 assert.equal((await handle('reports:list',{})).files.length,0);
 await handle('branches:select',{id:'default'});
 assert.equal((await handle('reports:list',{})).files.length,3);

 fs.writeFileSync(path.join(qa,'result.json'),JSON.stringify({ok:true,version:app.getVersion(),listedFiles:3,expandedPreview:true,previewSurvivesWorkbookUpdate:true,sheetAndPageRetained:true,unrelatedPreviewUntouched:true,mergedSheets:book.SheetNames.length,receipts:34,partialCostsMarked:true,customDirectory:true,oldReportsVisible:true,branchIsolation:true},null,2));
 win.close();
}
module.exports={fixture,run};
