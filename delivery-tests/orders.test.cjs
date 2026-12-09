const test=require('node:test'),assert=require('node:assert/strict');
const {allocation,share}=require('../delivery/allocate.cjs');
const {Orders,validate}=require('../delivery/orders.cjs');
const {catalogRows,productKey}=require('../delivery/catalog.cjs');
const {OrderWatch}=require('../delivery/order-watch.cjs');
test('formatting and confirmed cutting preferences match; add-ons and portions remain separate',()=>{
 assert.equal(productKey('示例烤鸡饭(不切)'),productKey('示例烤鸡饭（切块）'));
 assert.equal(productKey('烤鸡翅（去骨）/2块(切块)'),productKey('烤鸡翅（去骨）/2块'));
 assert.equal(productKey('鸡翅1个+鸡腿+米饭+茶饮(无糖款) (默认) (折后 ¥17.40)'),productKey('鸡翅1个+鸡腿+米饭+茶饮(无糖款)'));
 assert.notEqual(productKey('示例鸡腿饭(默认) (折后 ¥14.90)'),productKey('示例鸡腿饭(+烤鸡腿) (折后 ¥20.00)'));
 assert.notEqual(productKey('烧鸭(半斤-上格)'),productKey('烧鸭(半只)'));
});
test('Meituan uses only estimated income for operating receipts and margin, preserving raw settlement',()=>{
 const db=new Orders(':memory:'),store='示例',day='2026-11-04';
 const read=(id,actual,estimated,products)=>validate({id,day,time:'12:02',complete:true,actual,estimated,products,packaging:200,expenses:1716},day);
 db.setCost('叉烧饭',day,1000);db.setCost('鸭腿饭',day,900);
 db.save(store,day,[read('330000001',5000,5284,[{name:'叉烧饭',quantity:1,lineTotal:4300},{name:'鸭腿饭',quantity:1,lineTotal:2500}]),read('330000002',1234,null,[{name:'单独商品',quantity:1}])]);
 const s=db.summary(store,day);
 assert.equal(s.incomeOrders,1);assert.equal(s.incomeTotal,5284);
 assert.equal(s.orders.find(r=>r.id==='330000001').actual,5000);
 assert.equal(s.orders.find(r=>r.id==='330000001').incomeProfit,3384);
 assert.equal(s.orders.find(r=>r.id==='330000002').income,null);
 assert.equal(s.products.find(p=>p.name==='叉烧饭').income,3341);
 assert.equal(s.products.find(p=>p.name==='叉烧饭').incomeProfit,2341);
 db.close();
});
test('reconciliation names missing costs and amounts, preserves legacy orders, and exports unit margin',()=>{
 const {exportXls}=require('../delivery/order-xls.cjs'),XLSX=require('xlsx');
 const db=new Orders(':memory:'),store='核对示例',day='2026-11-04';
 try{
  db.setCost('叉烧饭',day,800);db.setCost('鸭腿饭',day,600);
  const make=(id,products,extra={})=>validate({id,day,time:'12:00',complete:true,estimated:2000,packaging:0,expenses:0,products,...extra},day);
  db.save(store,day,[
   make('330000101',[{name:'叉烧饭',quantity:2,lineTotal:2000}],{status:'已送达'}),
   make('330000102',[{name:'未录入套餐',quantity:1}]),
   make('330000103',[{name:'叉烧饭',quantity:1,lineTotal:1500},{name:'鸭腿饭',quantity:1,lineTotal:null}]),
   make('330000104',[{name:'叉烧饭',quantity:1,lineTotal:1500},{name:'鸭腿饭',quantity:1,lineTotal:1500}],{packaging:200,expenses:1000}),
   make('330000105',[{name:'叉烧饭',quantity:1,lineTotal:1000},{name:'鸭腿饭',quantity:1,lineTotal:1000}],{expenses:null,feeIssues:['佣金']}),
   make('330000106',[{name:'叉烧饭',quantity:1,lineTotal:2000}],{estimated:null}),
   make('330000107',[{name:'叉烧饭',quantity:1,lineTotal:2000}],{status:'部分退款'})
  ]);
  const legacy=[{name:'旧商品',quantity:2},{name:'旧配菜',quantity:1}];
  db.db.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?)').run(store,day,'330000108','12:00',JSON.stringify(legacy),null,2000);
  const s=db.summary(store,day,{all:true}),byId=id=>s.orders.find(o=>o.id===id);
  assert.equal(byId('330000101').status,'已送达');
  assert.equal(byId('330000101').allocationStatus,'单商品归集');
  assert.equal(byId('330000101').costStatus,'成本已齐');
  assert.match(byId('330000102').explanation,/未录入套餐.*商品成本设置.*2026-11-04/);
  assert.match(byId('330000103').explanation,/缺商品小计 「鸭腿饭」/);
  assert.equal(byId('330000103').incomeProfit,600,'whole-order profit remains usable with full costs');
  assert.match(byId('330000104').explanation,/相差 2.00 元/);
  assert.match(byId('330000105').explanation,/佣金/);
  assert.equal(byId('330000106').allocationStatus,'缺预计收入');
  assert.equal(byId('330000107').allocationStatus,'退款\/取消待核对');
  assert.match(byId('330000108').explanation,/旧记录.*重新采集/);
  assert.equal(s.products.find(p=>p.name==='叉烧饭').unitProfit,null,'incomplete product totals have no unit margin');
  db.setCost('未录入套餐',day,1250);
  const p=db.summary(store,day).products.find(p=>p.name==='未录入套餐');
  assert.equal(p.unitProfit,750);assert.equal(p.explanation,'');
  const book=XLSX.read(exportXls(db,store,day),{type:'buffer'}),sheet=XLSX.utils.sheet_to_json(book.Sheets['商品汇总']);
  assert.equal(sheet.find(r=>r['商品名称']==='未录入套餐')['单个商品毛利（元）'],7.5);
  assert.match(sheet.find(r=>r['商品名称']==='旧商品')['说明 / 补齐办法'],/旧记录/);
 }finally{db.close()}
});
test('screenshot calculation matches 52.84 yuan, with estimated basis',()=>{
 const products=[{lineTotal:4300,quantity:1},{lineTotal:2500,quantity:1}];
 const a=allocation(products,200,1716,null,5284);
 assert.deepEqual(a.map(p=>[p.basis,p.packing,p.expense,p.net]),[['estimated',126,1085,3341],['estimated',74,631,1943]]);
 assert.equal(allocation(products,200,1716,5000,5284),null,'never substitute estimate when actual is different');
 assert.equal(allocation([{...products[0],lineTotal:null},products[1]],200,1716,null,5284),null);
 assert.deepEqual(share(1,[2,1]),[1,0]);assert.deepEqual(share(200,[2,1]),[133,67]);
});
test('packing follows product amounts and complete legacy breakdowns are recalculated',()=>{
 const a=allocation([{lineTotal:1000,quantity:1},{lineTotal:600,quantity:5},{lineTotal:400,quantity:1}],1000,0,null,3000);
 assert.deepEqual(a.map(p=>p.net),[1500,900,600]);
 assert.deepEqual(a.map(p=>p.packing),[500,300,200]);
 const db=new Orders(':memory:'),store='旧版示例',day='2026-11-04';
 try{
  const items=[{name:'叉烧饭',quantity:1,basis:'estimated',listed:4300,packing:100,expense:1079,net:3321},{name:'鸭腿饭',quantity:1,basis:'estimated',listed:2500,packing:100,expense:637,net:1963}];
  db.db.prepare('INSERT INTO orders VALUES(?,?,?,?,?,?,?)').run(store,day,'330000199','12:00',JSON.stringify({items}),null,5284);
  assert.deepEqual(db.summary(store,day).orders[0].items.map(p=>p.net),[3341,1943]);
 }finally{db.close()}
});
test('XLS totals are labeled, packing increases revenue only, and unit totals are weighted averages',()=>{
 const {exportXls}=require('../delivery/order-xls.cjs'),XLSX=require('xlsx');
 const db=new Orders(':memory:'),day='2026-11-04',store='合计示例';
 try{
  db.setCost('套餐',day,800);db.setCost('配菜',day,200);
  db.save(store,day,[validate({id:'330000301',day,time:'12:00',complete:true,estimated:3000,packaging:1000,expenses:0,
   products:[{name:'套餐',quantity:2,lineTotal:1600},{name:'配菜',quantity:1,lineTotal:400}]},day)]);
  const b=XLSX.read(exportXls(db,store,day),{type:'buffer',cellNF:true});
  const rows=name=>XLSX.utils.sheet_to_json(b.Sheets[name],{header:1,defval:null});
  const product=rows('商品汇总'),labels=product.find(r=>r[0]==='合计项目'),totals=product.find(r=>r[0]==='合计结果');
  assert.equal(labels[2],'实收合计（元）');assert.equal(labels[4],'商品毛利合计（元）');
  assert.deepEqual(totals.slice(1,5),[3,30,18,12]);
  assert.equal(labels[5],'总体毛利率');assert.equal(totals[5],0.4);
  assert.equal(totals[6],4);assert.equal(totals[8],6);
  assert.equal(product[0][5],'毛利率');
  assert.equal(product[1][5],product[1][4]/product[1][2]);
  const detail=rows('商品分摊明细'),detailTotals=detail.find(r=>r[0]==='合计结果');
  assert.equal(detail[0][4],'打包费收入分摊（元）');
  assert.deepEqual(detailTotals.slice(2,7),[3,20,10,0,30]);
  assert.equal(b.Sheets['商品汇总']['F2'].z,'0.00%;[Red]-0.00%');
  assert.equal(b.Sheets['商品汇总']['G2'].z,'#,##0.00####;[Red]-#,##0.00####');
  db.save(store,day,[validate({id:'330000302',day,time:'12:01',complete:true,estimated:500,products:[{name:'缺成本商品',quantity:1}]},day)]);
  const partial=XLSX.read(exportXls(db,store,day),{type:'buffer'}),p=XLSX.utils.sheet_to_json(partial.Sheets['商品汇总'],{header:1,defval:null});
  assert.match(p.find(r=>r[0]==='合计项目')[3],/已知部分/);
  assert.equal(p.find(r=>r[0]==='合计结果')[5],null);
  assert.equal(p.find(r=>r[0]==='合计结果')[4],12);
  const empty=XLSX.read(exportXls(db,'无订单门店',day),{type:'buffer'});
  assert.equal(XLSX.utils.sheet_to_json(empty.Sheets['商品汇总'],{header:1}).find(r=>r[0]==='合计结果')[1],0);
 }finally{db.close()}
});
test('an order ID is written once; cost history and refunds are explicit',()=>{
 const db=new Orders(':memory:'),day='2026-11-04',store='测试';
 const o=validate({id:'330000001',day,time:'12:02',complete:true,status:'已完成',actual:3000,products:[{name:'叉烧饭',quantity:2}]},day);
 db.setCost('叉烧饭','2026-11-01',800);
 db.setCost('叉烧饭','2026-11-05',900);
 assert.equal(db.save(store,day,[o]),1);
 assert.equal(db.save(store,day,[o]),0);
 assert.equal(db.summary(store,day).products[0].profit,1400);
 assert.equal(db.save(store,day,[{...o,status:'部分退款'}]),1);
 assert.equal(db.summary(store,day).excluded,1);
 assert.equal(db.summary(store,day).products.length,0);
 db.close();
});
test('catalog joins verified double-combo variants without conflating sizes or price bands',()=>{
 const day='2026-11-04',store='示例门店',db=new Orders(':memory:');
 const rows=catalogRows([['分类','产品名','总成本'],['双拼系列','鸡肉拼豆腐饭',12.5],[null,'豆腐拼鸡肉饭',12.5],['推荐','示例鸡腿饭+时蔬',8.6],['拼好饭','示例鸡腿饭+时蔬',7.8],['酱料','白砂糖',0.0007]]);
 assert.equal(rows.length,4);assert.equal(productKey('豆腐拼鸡肉饭'),productKey('鸡肉拼豆腐饭'));
 assert.notEqual(productKey('烧鸭（约250g）'),productKey('烧鸭（约500g）'));
 db.importCatalog(rows,day);
 const item=(id,name,qty=1,category='')=>validate({id,day,time:'12:02',complete:true,actual:3000,category,products:[{name,quantity:qty}]},day);
 db.save(store,day,[item('330000001','豆腐拼鸡肉饭',2),item('330000002','鸡肉拼豆腐饭'),item('330000003','示例鸡腿饭+时蔬',1,'拼好饭'),item('330000004','示例鸡腿饭+时蔬'),item('330000005','白砂糖')]);
 const s=db.summary(store,day);
 assert.equal(s.products.find(p=>p.name==='鸡肉拼豆腐饭').cost,3750);
 assert.equal(s.orders.find(o=>o.id==='330000003').cost,780);
 assert.equal(s.products.find(p=>p.name==='示例鸡腿饭+时蔬').costAmbiguous,true);
 assert.equal(s.products.find(p=>p.name==='白砂糖').cost,0.07);
 db.setCost('豆腐拼鸡肉饭',day,1300);
 db.importCatalog(rows.filter(x=>x.category!=='酱料'),day,{replaceDay:true});
 assert.equal(db.summary(store,day).products.find(p=>p.name==='鸡肉拼豆腐饭').cost,3900);
 assert.equal(db.costList(day).some(p=>p.name==='白砂糖'),false);
 db.close();
});
test('incomplete cards do not discard complete orders on the same or following page',async()=>{
 const db=new Orders(':memory:'),scope={store:'示例',day:'2026-11-04'};
 const make=(id,complete=true)=>({id,day:scope.day,time:'12:00',complete,products:[{name:'叉烧饭',quantity:1}]});
 let page=1;const watch=new OrderWatch({db,scope,alive:()=>true,notify:()=>{},updated:()=>{},wait:1,run:async(action)=>{
  if(action==='next'){page=2;return true}
  if(action==='first'){page=1;return true}
  const rows=page===1?[make('330000001'),make('330000002',false)]:[make('330000003')];
  return {ok:true,page,rows,sign:rows.map(r=>r.id).join(','),canNext:page===1,last:page===2};
 }});
 assert.equal((await watch.scan()).missing,1);
 assert.equal(db.issues(scope.store,scope.day).length,1);
 assert.equal(db.summary(scope.store,scope.day).total,2);
 assert.equal(db.head(scope.store,scope.day),null);
 db.close();
});
test('full rescan replaces one shop and date only after all pages are valid',async t=>{
 for(const incomplete of [false,true])await t.test(incomplete?'incomplete page keeps the old data':'complete rescan replaces old orders',async()=>{
  const db=new Orders(':memory:'),scope={store:'示例',day:'2026-11-04'},otherDay='2026-11-03';
  try{
   const make=(id,day=scope.day,complete=true)=>({id,day,time:'12:00',complete,estimated:2000,products:[{name:'叉烧饭',quantity:1}]});
   const old=make('330000001'),first=make('330000002'),second=make('330000003',scope.day,!incomplete);
   db.save(scope.store,scope.day,[validate(old,scope.day)]);db.checkpoint(scope.store,scope.day,old.id);
   db.save('另一门店',scope.day,[validate(old,scope.day)]);
   db.save(scope.store,otherDay,[validate(make(old.id,otherDay),otherDay)]);
   db.setCost('叉烧饭',otherDay,850);
   const summary=()=>db.summary(scope.store,scope.day);
   let page=1,status,updates=0;
   const watch=new OrderWatch({db,scope,replace:true,once:true,alive:()=>true,notify:s=>{status=s},updated:n=>{if(n>0)updates++},wait:1,run:async action=>{
    if(action==='next'){assert.deepEqual(summary().orders.map(o=>o.id),[old.id]);page=2;return true}
    if(action==='first'){page=1;return true}
    const row=page===1?first:second;
    return {ok:true,page,rows:[row],sign:row.id,canNext:page===1,last:page===2,totalOrders:2};
   }});
   await watch.loop();
   assert.equal(db.summary('另一门店',scope.day).total,1);
   assert.equal(db.summary(scope.store,otherDay).total,1);
   if(incomplete){
    assert.match(status.message,/原订单已保留/);
    assert.equal(db.head(scope.store,scope.day),old.id);
    assert.deepEqual(summary().orders.map(o=>o.id),[old.id]);
    assert.equal(db.issues(scope.store,scope.day).length,1);
   }else{
    assert.equal(status.status,'done');
    assert.equal(db.head(scope.store,scope.day),first.id);
    assert.deepEqual(new Set(summary().orders.map(o=>o.id)),new Set([first.id,second.id]));
    assert.equal(summary().products[0].incomeProfit,2300);
    assert.equal(updates,1);
   }
  }finally{db.close()}
 });
});
