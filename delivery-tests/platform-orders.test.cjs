const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Orders,validate}=require('../delivery/orders.cjs'),{exportXls}=require('../delivery/order-xls.cjs');
const {catalogRows}=require('../delivery/catalog.cjs');
test('platform orders remain isolated while costs and exported profit use the shared catalog',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-monitor-platform-')),costFile=path.join(dir,'meituan.sqlite3'),day='2026-11-04',store='示例店';
 let meituan,taobao,reader;
 try{
  meituan=new Orders(costFile);taobao=new Orders(path.join(dir,'taobao.sqlite3'),{costFile});
  meituan.setCost('鸭腿饭',day,780);
  const row={id:'3300000000000000001',day,time:'12:30',products:[{name:'鸭腿饭',quantity:1,lineTotal:2800}],packaging:160,expenses:1553,estimated:1407,complete:true};
  taobao.save(store,day,[validate(row,day)]);
  meituan.save(store,day,[validate({...row,estimated:3000},day)]);
  assert.equal(taobao.summary(store,day).incomeTotal,1407);
  assert.equal(meituan.summary(store,day).incomeTotal,3000);
  assert.equal(taobao.summary(store,day).products[0].incomeProfit,627);
  meituan.setCost('鸭腿饭',day,800);
  reader=new Orders(path.join(dir,'taobao.sqlite3'),{readOnly:true,costFile});
  assert.equal(reader.summary(store,day).products[0].incomeProfit,607);
  const XLSX=require('xlsx'),book=XLSX.read(exportXls(reader,store,day,'淘宝闪购'),{type:'buffer'});
  const rows=XLSX.utils.sheet_to_json(book.Sheets['商品汇总'],{header:1});
  assert.equal(rows[1][2],14.07);assert.equal(rows[1][3],8);assert.equal(rows[1][4],6.07);
  assert(XLSX.utils.sheet_to_json(book.Sheets['整单核算'],{header:1})[0].includes('淘宝闪购订单状态'));
 }finally{reader?.close();taobao?.close();meituan?.close();fs.rmSync(dir,{recursive:true,force:true})}
});
test('saved JD orders use exact costs after removing default and grouping cutting choices',()=>{
 const day='2026-11-05',store='示例店',db=new Orders(':memory:',{platform:'jd'}),other=new Orders(':memory:');
 try{
  const catalog=catalogRows([['分类','产品名','总成本'],['示例主食','示例烤鸡饭',11.3]],{exact:true});
  for(const target of [db,other]){
   target.replaceExactCatalog(catalog,day,'test-jd');
   target.save(store,day,['示例烤鸡饭（不切） 默认','示例烤鸡饭（切块）（默认）','示例烤鸡饭（加饭） 默认'].map((name,i)=>validate({
    id:'330000000000000000'+(i+1),day,time:'12:30',products:[{name,quantity:1,lineTotal:2000}],
    packaging:0,expenses:500,estimated:1500,complete:true
   },day)));
  }
  const s=db.summary(store,day,{all:true});
  assert.equal(s.total,3);assert.equal(s.incomeTotal,4500);assert.equal(s.unknown,1);
  assert.equal(s.products[0].name,'示例烤鸡饭');
  assert.equal(s.products[0].quantity,2);assert.equal(s.products[0].cost,2260);
  assert.equal(s.products[0].incomeProfit,740);
  assert.equal(s.products[1].name,'示例烤鸡饭（加饭）');assert.equal(s.products[1].cost,null);
  assert.equal(s.orders.at(-1).items[0].name,'示例烤鸡饭（不切）');
  assert.equal(other.summary(store,day).unknown,3);
  const XLSX=require('xlsx'),book=XLSX.read(exportXls(db,store,day,'京东外卖'),{type:'buffer'});
  const rows=XLSX.utils.sheet_to_json(book.Sheets['商品汇总'],{header:1});
  assert.deepEqual(rows[1].slice(0,5),['示例烤鸡饭',2,30,22.6,7.4]);
 }finally{db.close();other.close()}
});
