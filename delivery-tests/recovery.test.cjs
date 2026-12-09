const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Orders,validate}=require('../delivery/orders.cjs'),{OrderWatch}=require('../delivery/order-watch.cjs'),{PlatformBatch}=require('../delivery/platform-batch.cjs'),{exportXls}=require('../delivery/order-xls.cjs');
const day='2026-11-05',store='验收店';
const raw=(id,serial=26)=>({id,serial,day,time:'12:00',products:[{name:'叉烧饭',quantity:1,lineTotal:2000}],complete:true,estimated:1500,packaging:100,expenses:600,expectedKinds:1,expectedQuantity:1});
test('timed-out detail is isolated, complete orders export and other platforms finish',async()=>{
 const db=new Orders(':memory:'),bad={...raw('330000002',25),complete:false,products:[]};let state;
 try{
  const watch=new OrderWatch({db,scope:{store,day},once:true,alive:()=>true,updated:()=>{},notify:s=>state=s,wait:1,timeout:3,run:async action=>action==='expand'?true:{ok:true,page:1,rows:[raw('330000001'),bad],sign:'1,2',last:true,expand:1,pendingDetails:1}});
  await watch.loop();assert.equal(state.status,'partial');assert(watch.stopped);assert.equal(db.summary(store,day).total,1);
  const issue=db.issues(store,day)[0];assert.equal(issue.serial,25);assert.equal(issue.page,1);assert.match(issue.reason,/只读到 0/);assert.match(issue.reason,/等待超时/);
  const XLSX=require('xlsx'),book=XLSX.read(exportXls(db,store,day),{type:'buffer'});
  assert(book.Sheets['待补齐订单']);assert.equal(XLSX.utils.sheet_to_json(book.Sheets['整单核算'],{header:1})[1][0],'美团第26单');
  const states=[];const batch=new PlatformBatch({branchId:'test',day,shops:{meituan:store,taobao:store,jd:store},notify:()=>{},finish:async()=>{},collect:async row=>{states.push(row.platform);return row.platform==='meituan'?{status:'partial',orders:1,file:'partial.xls',message:'完整订单已生成'}:{orders:3,file:'complete.xls'}}});
  await batch.run();assert.deepEqual(states,['meituan','taobao','jd']);assert.equal(batch.status,'partial');assert.equal(batch.rows[0].status,'partial');assert.equal(batch.rows[0].orders,1);assert.equal(batch.rows[2].status,'done');
 }finally{db.close()}
});
test('manual repair validates counts, persists, recalculates profit, and survives re-read and replacement',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-monitor-repair-')),file=path.join(dir,'orders.db');let db=new Orders(file);
 try{
  const row=raw('330000002',25);db.recordIssues(store,day,[{...row,complete:false,products:[]}],2);db.setCost('叉烧饭',day,800);
  assert.throws(()=>db.repair(store,day,row.id,{...row,products:[{name:'叉烧饭',quantity:2}]}),/总数量应为 1/);
  assert.throws(()=>db.repair(store,day,row.id,{...row,id:'330000009'}),/不能更改/);
  assert.throws(()=>db.repair(store,day,row.id,{...row,estimated:null}),/预计收入/);
  db.repair(store,day,row.id,row);assert.equal(db.issues(store,day).length,0);assert.equal(db.summary(store,day).orders[0].incomeProfit,700);
  db.close();db=new Orders(file);assert.equal(db.repaired(store,day,row.id).serial,25);
  db.save(store,day,[validate({...row,estimated:1},day)]);assert.equal(db.summary(store,day).orders[0].income,1500);
  const watch=new OrderWatch({db,scope:{store,day},replace:true,once:true,alive:()=>true,notify:s=>assert.notEqual(s.status,'paused'),updated:()=>{},run:async()=>({ok:true,page:1,sign:row.id,last:true,totalOrders:1,rows:[{...row,complete:false,products:[]}]})});
  await watch.loop();assert.equal(db.summary(store,day).total,1);assert(db.summary(store,day).orders[0].manual);assert.equal(db.issues(store,day).length,0);
  const completeRescan=new OrderWatch({db,scope:{store,day},replace:true,once:true,alive:()=>true,notify:()=>{},updated:()=>{},run:async()=>({ok:true,page:1,sign:row.id,last:true,totalOrders:1,rows:[{...row,estimated:1}]})});
  await completeRescan.loop();assert(db.summary(store,day).orders[0].manual);assert.equal(db.summary(store,day).orders[0].income,1500);
 }finally{db.close();fs.rmSync(dir,{recursive:true,force:true})}
});
test('daily badge controls sorting; IDs still deduplicate and missing badges are never invented',()=>{
 const db=new Orders(':memory:',{platform:'taobao'});
 try{
  db.save(store,day,[raw('330000001',9),raw('330000002',26),raw('330000003',null)].map(r=>validate(r,day)));
  const rows=db.summary(store,day,{all:true}).orders;
  assert.deepEqual(rows.map(r=>r.serial),[26,9,null]);assert.equal(rows[0].label,'淘宝第26单');assert.equal(rows[2].label,'淘宝订单（流水号未采到）');
  db.save(store,day,[validate(raw('330000002',26),day)]);assert.equal(db.summary(store,day).total,3);
 }finally{db.close()}
});
test('page totals detect unlocated missing orders and unknown totals never claim complete',async()=>{
 for(const expected of [3,null]){
  const db=new Orders(':memory:');let status;
  try{
   const rows=[raw('330000001'),raw('330000002',25)];
   const watch=new OrderWatch({db,scope:{store,day},once:true,alive:()=>true,notify:s=>status=s,updated:()=>{},run:async()=>({ok:true,page:1,rows,sign:'1,2',last:true,totalOrders:expected})});
   await watch.loop();assert.equal(status.status,'partial');assert.equal(db.head(store,day),null);
   let a=db.captureState(store,day);assert.equal(a.captured,2);assert.equal(a.issues,0);assert.equal(a.difference,expected===null?null:1);
   if(expected===3){
    rows.push(raw('330000003',24));watch.stopped=false;await watch.loop();
    a=db.captureState(store,day);assert.equal(a.difference,0);assert.equal(a.status,'matched');assert.equal(status.status,'done');
   }else assert.match(status.message,/未识别/);
  }finally{db.close()}
 }
});
test('confirmed cancelled order with no product detail counts once but never enters sales or profit',()=>{
 const db=new Orders(':memory:');
 try{
  const row={...raw('330000002'),complete:false,products:[],estimated:null};db.recordIssues(store,day,[row],1);db.audit(store,day,{expected:1,status:'finished'});
  assert.throws(()=>db.repair(store,day,row.id,{...row,status:'已取消'}),/勾选确认/);
  db.repair(store,day,row.id,{...row,status:'已取消',excludeConfirmed:true});
  const s=db.summary(store,day);assert.equal(s.total,1);assert.equal(s.excluded,1);assert.equal(s.products.length,0);assert.equal(s.incomeTotal,0);assert.equal(s.orders[0].incomeProfit,null);assert.equal(db.captureState(store,day).status,'matched');
 }finally{db.close()}
});
test('a day containing only an unread order still exports its pending detail and zero captured count',async()=>{
 const db=new Orders(':memory:');let status;
 try{
  const row={...raw('330000001'),complete:false,products:[]};
  const watch=new OrderWatch({db,scope:{store,day},once:true,alive:()=>true,updated:()=>{},notify:s=>status=s,run:async()=>({ok:true,page:1,sign:row.id,last:true,totalOrders:1,rows:[row]})});
  await watch.loop();assert.equal(status.status,'partial');assert.equal(db.captureState(store,day).captured,0);assert.equal(db.captureState(store,day).difference,1);
  const XLSX=require('xlsx'),book=XLSX.read(exportXls(db,store,day),{type:'buffer'});assert(book.Sheets['待补齐订单']);
  assert.equal(XLSX.utils.sheet_to_json(book.Sheets['采集状态'],{header:1}).find(row=>row[0]==='已录入订单数')[1],0);
 }finally{db.close()}
});
