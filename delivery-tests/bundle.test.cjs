const test=require('node:test'),assert=require('node:assert/strict');
const {parseComponents}=require('../delivery/bundle.cjs'),{Orders,validate}=require('../delivery/orders.cjs'),{exportXls}=require('../delivery/order-xls.cjs');
const day='2026-11-05',store='示例店',names=['烤鸡(一份（约500g）)','番茄炒蛋','凉拌豆腐','清炒时蔬/盒'];
const text=names.map(n=>n+' x1').join('，'),components=parseComponents(text);
const raw=(quantity=1)=>({id:'330000001',day,time:'12:00',complete:true,estimated:7000*quantity,packaging:100*quantity,expenses:1100*quantity,products:[{name:'示例四人餐',quantity,lineTotal:8000*quantity,components}]});
test('bundle text preserves full specifications and rejects incomplete component lists',()=>{
 assert.deepEqual(components.map(x=>x.name),names);assert.equal(components.length,4);
 assert.equal(parseComponents('烧鸭 x1，五花肉数量未知'),null);assert.equal(parseComponents('烧鸭(约500g x1，五花肉 x1'),null);
 assert.equal(parseComponents('顾客地址 x1，烧鸭 x1'),null);
 assert.equal(parseComponents('示例家庭套餐'),null);
});
test('four component costs replace the parent price and multiply by bundle count without duplicating revenue',()=>{
 const db=new Orders(':memory:');
 try{
  db.setCost('示例四人餐',day,99999);[700,500,300,200].forEach((v,i)=>db.setCost(names[i],day,v));
  db.save(store,day,[validate(raw(2),day)]);
  let s=db.summary(store,day,{all:true});assert.equal(s.total,1);assert.equal(s.orders[0].cost,3400);assert.equal(s.orders[0].income,14000);assert.equal(s.orders[0].incomeProfit,10600);
  assert.equal(s.products[0].cost,3400);assert.equal(s.products[0].quantity,2);assert.equal(s.components.length,4);assert(s.components.every(c=>c.quantity===2));
  assert.equal(s.components.reduce((sum,c)=>sum+c.cost,0),3400);
  const XLSX=require('xlsx'),book=XLSX.read(exportXls(db,store,day),{type:'buffer'}),rows=XLSX.utils.sheet_to_json(book.Sheets['套餐成本明细'],{header:1});
  assert.equal(rows[1][3],2);assert.equal(rows[1][5],14);assert.equal(rows[4][2],names[3]);
  db.setCost(names[3],day,300);s=db.summary(store,day);assert.equal(s.products[0].cost,3600,'cost correction must recalculate saved components without recollection');
 }finally{db.close()}
});
test('missing component names keep the whole bundle cost blank even if a parent cost exists',()=>{
 const db=new Orders(':memory:');
 try{
  db.setCost('示例四人餐',day,4500);db.setCost(names[0],day,700);db.save(store,day,[validate(raw(),day)]);
  const s=db.summary(store,day);assert.equal(s.orders[0].cost,null);assert.equal(s.products[0].cost,null);assert.equal(s.orders[0].income,7000);assert.equal(s.unknown,1);assert.match(s.orders[0].explanation,/番茄炒蛋/);assert.match(s.products[0].explanation,/不再叠加套餐总成本/);
  const other=validate({...raw(),id:'330000002',products:[{name:'普通套餐',quantity:1,lineTotal:8000}]},day);assert(other);
 }finally{db.close()}
});
