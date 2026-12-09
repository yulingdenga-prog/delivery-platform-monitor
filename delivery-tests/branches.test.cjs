const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Branches}=require('../delivery/branches.cjs');
test('branch partitions stay separate across shops and platforms and survive renaming and restart',()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-monitor-branches-'));
 try{
  const file=path.join(folder,'门店配置.json'),branches=new Branches(file,'默认门店');
  assert.equal(branches.partition('meituan'),'persist:delivery-monitor-meituan');
  assert.equal(branches.home('taobao'),'https://melody.shop.ele.me/');
  branches.add('二分店');
  const second=branches.current().id,partition=branches.partition('meituan');
  assert.notEqual(partition,'persist:delivery-monitor-meituan');
  assert.equal(branches.home('taobao'),'https://melody.shop.ele.me/','other shops must use the shop-neutral merchant entry');
  assert.notEqual(partition,branches.partition('taobao'));
  branches.bindShop('meituan','二分店完整后台名称');
  assert.throws(()=>branches.bindShop('meituan','其他门店'),/对应门店/);
  branches.rename(second,'二分店改名');
  const restored=new Branches(file);
  assert.equal(restored.current().name,'二分店改名');
  assert.equal(restored.partition('meituan'),partition);
  assert.equal(restored.current().shops.meituan,'二分店完整后台名称');
  restored.add('三分店');
  assert.notEqual(restored.partition('meituan'),partition);
  restored.select('default');
  assert.equal(restored.partition('meituan'),'persist:delivery-monitor-meituan');
  assert.throws(()=>restored.add('默认门店'),/同名/);
  assert.throws(()=>restored.select('../outside'),/已有门店/);
 }finally{fs.rmSync(folder,{recursive:true,force:true})}
});
