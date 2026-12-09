const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Branches}=require('../delivery/branches.cjs'),{Orders,validate}=require('../delivery/orders.cjs');
test('legacy branches migrate to Delivery Monitor and changing brand retains platform login partitions',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-monitor-brands-')),file=path.join(root,'branches.json');
 try{
  fs.writeFileSync(file,JSON.stringify({selected:'default',branches:[{id:'default',name:'旧门店',shops:{meituan:'旧门店'}}]}));
  const b=new Branches(file),partition=b.partition('meituan');assert.equal(b.current().brandId,'default-brand');assert.equal(b.data.brands[0].name,'默认品牌');
  const other=b.addBrand('其他品牌');b.setBrand('default',other.id);assert.equal(b.partition('meituan'),partition);assert.equal(b.current().shops.meituan,'旧门店');
  b.add('其他品牌二店');assert.equal(b.current().brandId,other.id);
  const restored=new Branches(file);assert.equal(restored.data.brands.length,2);assert.equal(restored.current().brandId,other.id);
  assert.throws(()=>restored.addBrand('默认品牌'),/同名品牌/);assert.throws(()=>restored.setBrand('default','../bad'),/已有品牌/);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});
test('same product costs stay independent in separate brand books across repeated context switches',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-monitor-cost-brand-')),main=path.join(root,'orders.db'),otherFile=path.join(root,'other.db'),db=new Orders(main),other=new Orders(otherFile),day='2026-11-05';
 try{
  db.setCost('同名饭',day,850);other.setCost('同名饭',day,1200);
  db.save('测试店',day,[validate({id:'330000001',day,time:'12:00',complete:true,estimated:2000,products:[{name:'同名饭',quantity:1}]},day)]);
  for(let i=0;i<3;i++){
   db.useCostFile(otherFile);assert.equal(db.summary('测试店',day).orders[0].cost,1200);assert.equal(db.costList(day)[0].cents,1200);
   db.useCostFile(main);assert.equal(db.summary('测试店',day).orders[0].cost,850);assert.equal(db.costList(day)[0].cents,850);
  }
  other.setCost('同名饭',day,1300);db.useCostFile(otherFile);assert.equal(db.summary('测试店',day).orders[0].cost,1300);db.useCostFile(main);assert.equal(db.summary('测试店',day).orders[0].cost,850);
 }finally{db.close();other.close();fs.rmSync(root,{recursive:true,force:true})}
});
