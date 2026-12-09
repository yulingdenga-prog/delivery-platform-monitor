const {validate}=require('./orders.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
class OrderWatch{
 constructor({db,run,scope,alive,notify,updated,replace=false,once=false,poll=15000,wait=450,timeout=9000}){
  Object.assign(this,{db,run,scope,alive,notify,updated,replace,once,poll,wait,timeout});this.stopped=false;this.visits=0;
 }
 set(status,message){this.notify({status,message,visits:this.visits,...this.scope})}
 stop(){this.stopped=true;clearTimeout(this.timer)}
 guard(){if(this.stopped)throw Error('已停止');if(!this.alive())throw Error('已离开原订单页或日期已变，请重新启动采集。')}
 async get(){
  this.guard();const r=await this.run('read',this.scope);this.guard();
  if(!r?.ok)throw Error(r?.reason||'没有读到订单列表。');return r;
 }
 async move(direction,current){
  this.guard();const next=await this.run(direction,{...this.scope,page:current.page,sign:current.sign});
  if(next!==true)throw Error(next?.reason||'未找到唯一可用的翻页按钮，或页面已刷新，已暂停。');
  const expiry=Date.now()+this.timeout;
  while(Date.now()<expiry){
   await sleep(this.wait);this.guard();let r;
   try{r=await this.get()}catch(e){this.guard();continue}
   if(direction==='next'&&r.page===current.page+1&&r.sign&&r.sign!==current.sign)return r;
   if(direction==='first'&&r.page<current.page&&r.sign&&r.sign!==current.sign)return r;
  }
  throw Error('翻页未读到新的订单列表，已停止；已保存记录仍保留。');
 }
 async scan(staged=null){
  const {store,day}=this.scope,lastAudit=this.db.captureState(store,day),previous=staged||this.db.issues(store,day).length||lastAudit&&lastAudit.status!=='matched'?null:this.db.head(store,day);
  let page=await this.get(),head='',missing=0;
  for(let i=0;page.page>1&&i<100;i++)page=await this.move('first',page);
  if(page.page!==1)throw Error('无法回到订单列表第 1 页。');
  if(page.empty){if(previous||staged)throw Error('网页没有订单，请核对门店、日期与筛选条件。');this.db.audit(store,day,{expected:page.totalOrders===0?0:null,seen:0,status:'finished'});this.updated(0);return {audit:this.db.captureState(store,day)}}
  const firstPage=page;
  const seen=new Set(),observed=new Set();
  for(let i=0;i<1000;i++){
   this.guard();
   if(seen.has(page.sign))throw Error('翻页后重复出现相同订单，已停止，避免遗漏。');
   seen.add(page.sign);this.visits++;
   this.set(staged?'rebuilding':previous===null?'backfill':'updating',`正在核对第 ${page.page} 页`+(staged?'，原订单仍可查看。':''));
   // Open one product section at a time and wait for its detail request to settle.
   // This also supports the existing Meituan adapter that opens a rendered batch.
   for(let n=0;page.expand&&page.rows.some(r=>r.day===day&&!r.complete)&&n<50;n++){
    const original=page;
    if(await this.run('expand',{...this.scope,page:page.page,sign:page.sign})!==true){page.rows.filter(r=>!r.complete).forEach(r=>r.detailTimeout=true);break}
    const expiry=Date.now()+this.timeout;
    do{
     await sleep(this.wait);page=await this.get();
     if(page.sign!==original.sign||page.page!==original.page)throw Error('展开时订单列表发生变化，已暂停，请重新启动。');
    }while(Date.now()<expiry&&(page.pendingDetails||(page.expand===original.expand&&page.rows.filter(r=>r.complete).length===original.rows.filter(r=>r.complete).length)));
    if(page.pendingDetails||(page.expand===original.expand&&page.rows.filter(r=>r.complete).length===original.rows.filter(r=>r.complete).length)){page.rows.filter(r=>!r.complete).forEach(r=>r.detailTimeout=true);break}
   }
   if(staged&&Number.isInteger(firstPage.totalOrders)&&Number.isInteger(page.totalOrders)&&firstPage.totalOrders!==page.totalOrders){
    throw Error('重采期间网页订单数发生变化，请待数据稳定后重试。');
   }
   const today=page.rows.filter(r=>r.day===day);
   if(staged&&today.length!==page.rows.length)throw Error('网页包含其他日期的订单，请只筛选所选日期。');
   for(const r of today){
    if(staged&&observed.has(r.id))throw Error('重采期间发现订单跨页重复，请待网页数据稳定后重试。');
    observed.add(r.id);
   }
   const parsed=[],failed=[];
   for(const row of today){
    const valid=this.db.repaired(store,day,row.id)||validate(row,day);
    if(valid)parsed.push(valid);else failed.push(row);
   }
   const unread=page.unread||Array.from({length:Math.min(page.unparsed||0,100)},()=>({}));
   for(const row of unread){
    const saved=row.id&&this.db.repaired(store,day,row.id);
    if(saved){parsed.push(saved);observed.add(saved.id)}else failed.push(row);
   }
   missing+=failed.length;
   this.db.recordIssues(store,day,failed,page.page);
   if(failed.length)this.updated(0);
   if(!head)head=parsed[0]?.id||'';
   if(staged)staged.save(parsed);
   else{const changes=this.db.save(store,day,parsed);if(changes)this.updated(changes)}
   this.db.audit(store,day,{expected:firstPage.totalOrders,seen:observed.size,status:'running'});
   this.updated(0);
   const reachedTotal=Number.isInteger(page.totalOrders)&&page.totalOrders>0&&observed.size===page.totalOrders;
   if((previous&&today.some(x=>x.id===previous))||page.last||reachedTotal){
    if(staged){
     if(missing)throw Error(`有 ${missing} 笔商品未读全，原数据已保留。请到「订单与毛利 → 待补齐订单」查看具体缺项并补录，再重新采集。`);
     const expected=firstPage.totalOrders??page.totalOrders;
     if(Number.isInteger(expected)&&observed.size!==expected)throw Error('重采期间网页订单数发生变化或有遗漏，请重试。');
     const latest=page.page>1?await this.move('first',page):await this.get();
     if(latest.page!==1||latest.sign!==firstPage.sign||(Number.isInteger(latest.totalOrders)&&latest.totalOrders!==observed.size)){
      throw Error('重采期间首页订单已变化，请待数据稳定后重试。');
     }
     this.guard();
     const count=staged.commit(head);this.replace=false;this.db.audit(store,day,{expected:firstPage.totalOrders,seen:observed.size,status:'finished'});this.updated(count);
     return count;
    }
    for(let j=0;page.page>1&&j<100;j++)page=await this.move('first',page);
    const latest=await this.get(),audit=this.db.audit(store,day,{expected:latest.totalOrders??firstPage.totalOrders,seen:observed.size,status:'finished'});
    if(!missing&&audit.status==='matched')this.db.checkpoint(store,day,head);
    this.updated(0);return {missing:this.db.issues(store,day).length,audit};
   }
   if(!page.canNext)throw Error('尚未确认已到最后一页，已暂停；请反馈分页按钮样式。');
   page=await this.move('next',page);
  }
  throw Error('达到本轮页数上限，已暂停。');
 }
 async loop(){
  let staged;
  try{
   if(this.replace)staged=this.db.replacement(this.scope.store,this.scope.day);
   const count=await this.scan(staged);this.guard();
   const a=count?.audit||this.db.captureState(this.scope.store,this.scope.day);
   if(count?.missing||a&&a.status!=='matched'){
    const message=a?.expected===null?'网页总订单数未识别，暂不能确认是否采全。':a?`网页共 ${a.expected} 单，已录入 ${a.captured} 单，待补齐 ${a.issues} 单，差额 ${a.difference} 单。`:'';
    this.set('partial',message+'完整订单已保存并可生成 XLS。请到「订单与毛利」查看数量核对及待补齐订单，补齐前表格为部分数据。');this.stop();return
   }
   if(this.once){this.set('done',staged?`已用重新采集的 ${count} 笔订单替换原记录。`:'本轮订单采集完成。');this.stop();return}
   this.set('watching',staged?`已用重新采集的 ${count} 笔订单替换原记录，接下来从首页检查新增。`:'已保存本轮订单；接下来从首页检查新增，不反复扫当天旧页。');
   this.timer=setTimeout(()=>void this.loop(),this.poll);
  }catch(e){if(!this.stopped){const a=this.db.captureState(this.scope.store,this.scope.day);if(a)this.db.audit(this.scope.store,this.scope.day,{...a,status:'interrupted'});this.updated(0);this.set('paused',this.replace?'重新采集未完成，原订单已保留。'+e.message:e.message);this.stop()}}
  finally{if(staged)try{staged.close()}catch{}}
 }
}
module.exports={OrderWatch};
