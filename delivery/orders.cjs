const {DatabaseSync}=require('node:sqlite');
const {randomUUID}=require('node:crypto');
const {sequence,label,captureIssue,validId}=require('./capture-issues.cjs');
const {allocation}=require('./allocate.cjs');
const {unitsOf}=require('./bundle.cjs');
const {productKey,exactProductKey,jdProductName,jdCostName}=require('./catalog.cjs');
const dayCN=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
const validDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const validShop=s=>typeof s==='string'&&s.trim()&&s.length<=120&&!/[\u0000-\u001f]/.test(s);
const validName=s=>typeof s==='string'&&s.trim()&&s.length<=160&&!/[\u0000-\u001f]/.test(s)&&!/\d{8,}/.test(s);
const cents=n=>Number.isSafeInteger(n)&&Math.abs(n)<=100000000?n:null;
const orderItems=r=>JSON.stringify({items:r.products,status:r.status||'',category:r.category||'',billing:r.billing,serial:sequence(r.serial),...(r.manual?{manual:true,repairedAt:r.repairedAt}:{})});
function incomeCheck(items,billing,income,distributed,excluded){
 if(excluded)return {state:'退款/取消待核对',reason:'请在平台核对退款或取消结果及退款金额；该单暂不计入商品销量和毛利。'};
 if(income===null)return {state:'缺预计收入',reason:'未采到整单预计收入，请在平台展开该单金额明细后重新采集。'};
 if(items.length===1)return {state:'单商品归集',reason:''};
 if(distributed)return {state:'分摊已对齐',reason:''};
 if(!billing)return {state:'待补金额明细',reason:'旧记录未保存原始商品小计、打包费和支出明细；请在平台展开该单金额明细后重新采集。'};
 const missing=items.filter(x=>!Number.isSafeInteger(x.lineTotal)||x.lineTotal<0).map(x=>'「'+x.name+'」');
 const reasons=[];
 if(missing.length)reasons.push('缺商品小计 '+missing.join('、'));
 if(billing.packaging===null||billing.packaging<0)reasons.push('打包费未读全');
 if(billing.expenses===null||billing.expenses<0)reasons.push('订单优惠、佣金、配送补贴或配送费未读全或有冲突'+(billing.issues?.length?'（'+billing.issues.join('、')+'）':''));
 if(reasons.length)return {state:'待补金额明细',reason:reasons.join('；')+'。请在平台展开该单金额明细后重新采集。'};
 const listed=items.reduce((sum,x)=>sum+x.lineTotal,0),calculated=listed+billing.packaging-billing.expenses;
 const yuan=n=>(n/100).toFixed(2);
 return {state:'分摊差额待核对',reason:'商品小计 '+yuan(listed)+' + 打包费 '+yuan(billing.packaging)+' − 支出 '+yuan(billing.expenses)+' = '+yuan(calculated)+' 元，预计收入 '+yuan(income)+' 元，相差 '+yuan(Math.abs(calculated-income))+' 元。请在平台核对商品折后小计、订单优惠、佣金、配送补贴和配送费，再重新采集。'};
}
function validate(r,day){
 if(!r||typeof r.id!=='string'||!/^\d{8,30}$/.test(r.id)||r.day!==day||!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)||!r.complete||!Array.isArray(r.products)||!r.products.length&&!(r.manualExcluded===true&&/^(已取消|订单已取消|已退款|全额退款|部分退款|退款中)$/.test(r.status))||r.products.length>100)return null;
 const products=new Map(),actual=cents(r.actual),estimated=cents(r.estimated);
 for(const p of r.products){
  if(!validName(p?.name)||!Number.isInteger(p.quantity)||p.quantity<1||p.quantity>9999)return null;
  if(p.components!==undefined&&(!Array.isArray(p.components)||p.components.length<2||p.components.length>50||p.components.some(c=>!validName(c?.name)||!Number.isInteger(c.quantity)||c.quantity<1||c.quantity>9999)))return null;
  if(p.bundleIssue)return null;
 }
 // Meituan operating reports reconcile against the displayed estimate.
 const alloc=allocation(r.products.map(p=>({...p,lineTotal:cents(p.lineTotal)})),cents(r.packaging),cents(r.expenses),estimated===null?actual:null,estimated);
 r.products.forEach((p,i)=>{
  const name=p.name.trim(),components=p.components?.map(c=>({name:c.name.trim(),quantity:c.quantity})),key=JSON.stringify([name,components||null]);
  const row=products.get(key)||{name,quantity:0,lineTotal:0,...(components?{components}:{})};
  row.quantity+=p.quantity;
  const lineTotal=cents(p.lineTotal);
  row.lineTotal=row.lineTotal===null||lineTotal===null?null:row.lineTotal+lineTotal;
  if(alloc){row.basis=alloc[i].basis;for(const k of ['listed','packing','expense','net'])row[k]=(row[k]||0)+alloc[i][k]}
  products.set(key,row);
 });
 const status=typeof r.status==='string'&&/^(已完成|已送达|已取消|订单已取消|已退款|全额退款|部分退款|退款中|配送中|待接单)$/.test(r.status)?r.status:'';
 const billing={
  packaging:cents(r.packaging),expenses:cents(r.expenses),
  issues:Array.isArray(r.feeIssues)?r.feeIssues.filter(validName):[],
  fees:Array.isArray(r.fees)?r.fees.filter(f=>validName(f?.name)&&cents(f.value)!==null).map(f=>({name:f.name,value:f.value})):[]
 };
 return {id:r.id,time:r.time,serial:sequence(r.serial),products:[...products.values()],status,actual,estimated,billing,category:r.category==='拼好饭'?'拼好饭':''};
}
class Orders{
 constructor(file,options={}){
  const {costFile,platform,...sqliteOptions}=options;
  this.db=new DatabaseSync(file,{timeout:5000,...sqliteOptions});
  this.file=file;this.costFile=costFile||null;
  this.platform=platform||'meituan';this.jd=platform==='jd';
  this.costSchema=costFile?'shared_costs.':'';
  if(costFile)this.db.prepare('ATTACH DATABASE ? AS shared_costs').run(costFile);
  if(options.readOnly)return;
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA cache_size=-2048; PRAGMA temp_store=FILE; PRAGMA trusted_schema=OFF;
   CREATE TABLE IF NOT EXISTS orders(store TEXT NOT NULL,day TEXT NOT NULL,id TEXT NOT NULL,time TEXT NOT NULL,items TEXT NOT NULL,actual INTEGER,estimated INTEGER,PRIMARY KEY(store,day,id));
   CREATE INDEX IF NOT EXISTS order_time ON orders(store,day,time DESC,id DESC);
   CREATE TABLE IF NOT EXISTS progress(store TEXT NOT NULL,day TEXT NOT NULL,head TEXT NOT NULL,PRIMARY KEY(store,day));
   CREATE TABLE IF NOT EXISTS capture_issues(store TEXT NOT NULL,day TEXT NOT NULL,key TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(store,day,key));
   CREATE TABLE IF NOT EXISTS capture_runs(store TEXT NOT NULL,day TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(store,day));
   CREATE TABLE IF NOT EXISTS costs(name TEXT NOT NULL,since TEXT NOT NULL,cents INTEGER NOT NULL,PRIMARY KEY(name,since));
   CREATE TABLE IF NOT EXISTS catalog_costs(key TEXT NOT NULL,category TEXT NOT NULL,name TEXT NOT NULL,units INTEGER NOT NULL,since TEXT NOT NULL,PRIMARY KEY(key,category,since));
   CREATE TABLE IF NOT EXISTS ${this.costSchema}catalog_revisions(since TEXT PRIMARY KEY,id TEXT NOT NULL UNIQUE,matching TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS ${this.costSchema}cost_overrides(name TEXT NOT NULL,since TEXT NOT NULL,revision_id TEXT NOT NULL,PRIMARY KEY(name,since,revision_id));`);
 }
 useCostFile(file){
  const normalize=s=>require('node:path').resolve(s).toLowerCase(),desired=normalize(file)===normalize(this.file)?null:file;
  if((this.costFile===null&&desired===null)||(this.costFile&&desired&&normalize(this.costFile)===normalize(desired)))return;
  if(this.costFile)this.db.exec('DETACH DATABASE shared_costs');
  this.costFile=null;this.costSchema='';
  if(desired){this.db.prepare('ATTACH DATABASE ? AS shared_costs').run(desired);this.costFile=desired;this.costSchema='shared_costs.'}
 }
 save(store,day,rows,{manual=false,resolveKey=null}={}){
  const up=this.db.prepare(`INSERT INTO orders VALUES(?,?,?,?,?,?,?) ON CONFLICT(store,day,id) DO UPDATE SET time=excluded.time,items=excluded.items,actual=COALESCE(excluded.actual,orders.actual),estimated=COALESCE(excluded.estimated,orders.estimated)
   WHERE excluded.time<>orders.time OR excluded.items<>orders.items OR (excluded.actual IS NOT NULL AND excluded.actual IS NOT orders.actual) OR (excluded.estimated IS NOT NULL AND excluded.estimated IS NOT orders.estimated)`);
  this.db.exec('BEGIN');
  let changed=0;
  try{for(const r of rows){
   if(manual||!this.repaired(store,day,r.id))changed+=Number(up.run(store,day,r.id,r.time,orderItems(r),r.actual,r.estimated).changes);
   this.db.prepare('DELETE FROM capture_issues WHERE store=? AND day=? AND key=?').run(store,day,r.id);
  }if(resolveKey)this.db.prepare('DELETE FROM capture_issues WHERE store=? AND day=? AND key=?').run(store,day,resolveKey);this.db.exec('COMMIT');return changed}
  catch(e){this.db.exec('ROLLBACK');throw e}
 }
 issues(store,day){
  // Old read-only snapshots predate this table.
  if(!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='capture_issues'").get())return [];
  return this.db.prepare('SELECT payload FROM capture_issues WHERE store=? AND day=? ORDER BY key').all(store,day).map(r=>JSON.parse(r.payload));
 }
 captureState(store,day){
  if(!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='capture_runs'").get())return null;
  const saved=this.db.prepare('SELECT payload FROM capture_runs WHERE store=? AND day=?').get(store,day);
  if(!saved)return null;
  const state=JSON.parse(saved.payload),issues=this.issues(store,day),blocked=new Set(issues.map(x=>x.id));
  const captured=this.db.prepare('SELECT id FROM orders WHERE store=? AND day=?').all(store,day).filter(r=>!blocked.has(r.id)).length;
  const difference=state.expected===null?null:state.expected-captured;
  return {...state,captured,issues:issues.length,difference,status:['running','interrupted'].includes(state.status)?state.status:state.expected===null?'unverified':difference===0&&!issues.length?'matched':'partial'};
 }
 audit(store,day,state){
  const payload={...state,expected:Number.isInteger(state.expected)&&state.expected>=0?state.expected:null,at:new Date().toISOString()};
  this.db.prepare('INSERT INTO capture_runs VALUES(?,?,?) ON CONFLICT(store,day) DO UPDATE SET payload=excluded.payload').run(store,day,JSON.stringify(payload));
  return this.captureState(store,day);
 }
 recordIssues(store,day,rows,page){
  for(const issue of this.issues(store,day))if(!issue.id&&issue.page===page)this.db.prepare('DELETE FROM capture_issues WHERE store=? AND day=? AND key=?').run(store,day,issue.key);
  const put=this.db.prepare('INSERT INTO capture_issues VALUES(?,?,?,?) ON CONFLICT(store,day,key) DO UPDATE SET payload=excluded.payload');
  for(const [i,row] of rows.entries()){
   if(validId(row.id)&&this.repaired(store,day,row.id))continue;
   const issue=captureIssue(row,day,page,i);put.run(store,day,issue.key,JSON.stringify(issue));
  }
 }
 repaired(store,day,id){
  const saved=this.db.prepare('SELECT * FROM orders WHERE store=? AND day=? AND id=?').get(store,day,id);
  if(!saved)return null;
  const payload=JSON.parse(saved.items);
  return payload.manual?{id:saved.id,time:saved.time,products:payload.items,status:payload.status,category:payload.category,billing:payload.billing,serial:payload.serial,actual:saved.actual,estimated:saved.estimated,manual:true,repairedAt:payload.repairedAt}:null;
 }
 repair(store,day,key,row){
  const issue=this.issues(store,day).find(x=>x.key===key);
  if(!issue)throw Error('这笔异常已处理或不属于所选门店日期，请刷新后查看。');
  const emptyExcluded=Array.isArray(row.products)&&!row.products.length&&row.excludeConfirmed===true&&/^(已取消|订单已取消|已退款|全额退款|部分退款|退款中)$/.test(row.status);
  if(!Array.isArray(row.products)||!row.products.length&&!emptyExcluded||row.products.length>100)throw Error('请填写 1 至 100 行商品。取消或退款订单无明细时，请核对状态并勾选确认。');
  if(issue.id&&row.id!==issue.id)throw Error('不能更改已定位订单的内部编号。');
  if(!emptyExcluded&&issue.expectedKinds!==null&&row.products?.length!==issue.expectedKinds)throw Error('请按网页标注补齐 '+issue.expectedKinds+' 行商品。');
  if(!emptyExcluded&&issue.expectedQuantity!==null&&row.products?.reduce((n,p)=>n+p.quantity,0)!==issue.expectedQuantity&&unitsOf(row.products)!==issue.expectedQuantity)throw Error('商品总数量应为 '+issue.expectedQuantity+' 件，请核对。');
  const valid=validate({...row,day,complete:true,manualExcluded:emptyExcluded},day);
  if(!valid)throw Error('请填写有效的订单编号、下单时间、商品名称和正整数数量。');
  if(valid.estimated===null&&!/退款|取消/.test(valid.status))throw Error('请填写平台显示的预计收入，不能用零代替缺失。');
  const repaired={...valid,manual:true,repairedAt:new Date().toISOString()};
  this.save(store,day,[repaired],{manual:true,resolveKey:key});
  return repaired;
 }
 replacement(store,day){
  if(!validShop(store)||!validDay(day))throw Error('重采门店或日期无效。');
  const table='temp.rescan_'+randomUUID().replace(/-/g,'');
  this.db.exec(`CREATE TABLE ${table}(id TEXT PRIMARY KEY,time TEXT NOT NULL,items TEXT NOT NULL,actual INTEGER,estimated INTEGER)`);
  const put=this.db.prepare(`INSERT OR REPLACE INTO ${table} VALUES(?,?,?,?,?)`);
  let closed=false,committed=false;
  const check=()=>{if(closed||committed)throw Error('这轮重采已结束。')};
  return {
   save:rows=>{check();for(const r of rows)put.run(r.id,r.time,orderItems(r),r.actual,r.estimated)},
   commit:head=>{
    check();
    const n=this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
    if(!n||!this.db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(head))throw Error('本次未采到完整订单，旧记录已保留。');
    this.db.exec('BEGIN IMMEDIATE');
    try{
     this.db.prepare('DELETE FROM orders WHERE store=? AND day=?').run(store,day);
     this.db.prepare(`INSERT INTO orders(store,day,id,time,items,actual,estimated) SELECT ?,?,id,time,items,actual,estimated FROM ${table}`).run(store,day);
     this.db.prepare(`DELETE FROM capture_issues WHERE store=? AND day=? AND key IN (SELECT id FROM ${table})`).run(store,day);
     this.checkpoint(store,day,head);
     this.db.exec('COMMIT');committed=true;return n;
    }catch(e){this.db.exec('ROLLBACK');throw e}
   },
   close:()=>{if(!closed){closed=true;this.db.exec(`DROP TABLE IF EXISTS ${table}`)}}
  };
 }
 head(store,day){return this.db.prepare('SELECT head FROM progress WHERE store=? AND day=?').get(store,day)?.head??null}
 checkpoint(store,day,head){this.db.prepare('INSERT INTO progress VALUES(?,?,?) ON CONFLICT(store,day) DO UPDATE SET head=excluded.head WHERE head<>excluded.head').run(store,day,head)}
 setCost(name,since,value){
  if(!validName(name)||!validDay(since)||!Number.isFinite(value)||value<0||value>100000000)throw Error('请填写有效商品、成本生效日期和单件成本。');
  this.db.exec('BEGIN IMMEDIATE');
  try{
   this.db.prepare(`INSERT INTO ${this.costSchema}costs VALUES(?,?,?) ON CONFLICT(name,since) DO UPDATE SET cents=excluded.cents`).run(name.trim(),since,value);
   this.db.prepare(`INSERT OR IGNORE INTO ${this.costSchema}cost_overrides SELECT ?,?,id FROM ${this.costSchema}catalog_revisions WHERE since>=?`).run(name.trim(),since,since);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 costs(day){
  const revision=this.catalogRevision(day);
  const scope=revision?`(c.since>=? OR EXISTS(SELECT 1 FROM ${this.costSchema}cost_overrides o WHERE o.name=c.name AND o.since=c.since AND o.revision_id=?))`:'c.since>=?';
  return new Map(this.db.prepare(`SELECT c.name,c.cents,c.since FROM ${this.costSchema}costs c WHERE ${scope} AND c.since=(SELECT max(x.since) FROM ${this.costSchema}costs x WHERE x.name=c.name AND x.since<=?)`).all(...(revision?[revision.since,revision.id,day]:['0001-01-01',day])).map(x=>[x.name,x]));
 }
 catalogRevision(day){
  if(!this.db.prepare(`SELECT 1 FROM ${this.costSchema}sqlite_master WHERE name='catalog_revisions' AND type='table'`).get())return null;
  return this.db.prepare(`SELECT * FROM ${this.costSchema}catalog_revisions WHERE since<=? ORDER BY since DESC LIMIT 1`).get(day)||null;
 }
 replaceExactCatalog(rows,since,id){
  if(!validDay(since)||!validName(id)||!Array.isArray(rows)||!rows.length||rows.some(r=>r.key!==exactProductKey(r.name)||!validName(r.name)||!validName(r.category)||!Number.isSafeInteger(r.units)||r.units<0))throw Error('更新成本表无效。');
  if(this.db.prepare(`SELECT 1 FROM ${this.costSchema}catalog_revisions WHERE id=?`).get(id))return false;
  this.db.exec('BEGIN IMMEDIATE');
  try{
   this.db.prepare(`DELETE FROM ${this.costSchema}catalog_costs WHERE since=?`).run(since);
   // The supplied table corrects this date; old manual estimates must not override it.
   this.db.prepare(`DELETE FROM ${this.costSchema}costs WHERE since=?`).run(since);
   this.db.prepare(`DELETE FROM ${this.costSchema}cost_overrides WHERE since=?`).run(since);
   const put=this.db.prepare(`INSERT INTO ${this.costSchema}catalog_costs VALUES(?,?,?,?,?)`);
   for(const r of rows)put.run(r.key,r.category,r.name,r.units,since);
   this.db.prepare(`INSERT INTO ${this.costSchema}catalog_revisions VALUES(?,?,'exact') ON CONFLICT(since) DO UPDATE SET id=excluded.id,matching=excluded.matching`).run(since,id);
   this.db.exec('COMMIT');return true;
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 importCatalog(rows,since,{replaceDay=false}={}){
  if(!validDay(since)||!Array.isArray(rows)||!rows.length)throw Error('成本生效日期或表格无效。');
  const up=this.db.prepare(`INSERT INTO ${this.costSchema}catalog_costs VALUES(?,?,?,?,?) ON CONFLICT(key,category,since) DO UPDATE SET name=excluded.name,units=excluded.units WHERE name<>excluded.name OR units<>excluded.units`);
  this.db.exec('BEGIN IMMEDIATE');
  try{
   if(replaceDay)this.db.prepare(`DELETE FROM ${this.costSchema}catalog_costs WHERE since=?`).run(since);
   let changed=0;
   for(const r of rows)changed+=Number(up.run(r.key,r.category,r.name,r.units,since).changes);
   this.db.exec('COMMIT');return {rows:rows.length,changed};
  }catch(e){this.db.exec('ROLLBACK');throw e}
 }
 catalog(day){
  const revision=this.catalogRevision(day);
  if(revision)return this.db.prepare(`SELECT * FROM ${this.costSchema}catalog_costs WHERE since=? ORDER BY name,category`).all(revision.since);
  return this.db.prepare(`SELECT c.* FROM ${this.costSchema}catalog_costs c WHERE c.since=(SELECT max(x.since) FROM ${this.costSchema}catalog_costs x WHERE x.key=c.key AND x.category=c.category AND x.since<=?) ORDER BY name,category`).all(day);
 }
 costList(day){
  return [...this.catalog(day).map(x=>({name:x.name,cents:x.units/10000,since:x.since,category:x.category})),...[...this.costs(day).values()].map(x=>({...x,category:'手动设置'}))];
 }
 stores(){return this.db.prepare('SELECT DISTINCT store FROM orders ORDER BY store LIMIT 100').all().map(x=>x.store)}
 summary(store,day,{offset=0,limit=40,all=false}={}){
  const exact=this.catalogRevision(day)?.matching==='exact',productKeyOf=exact?exactProductKey:productKey;
  const keyOf=this.jd?name=>productKeyOf(jdCostName(name)):productKeyOf;
  const costs=new Map(),catalog=new Map(),products=new Map(),orders=[],componentSummary=new Map();
  for(const x of [...this.costs(day).values()].sort((a,b)=>a.since.localeCompare(b.since)))costs.set(keyOf(x.name),{...x,units:Math.round(x.cents*10000)});
  for(const x of this.catalog(day)){
   const key=this.jd?keyOf(x.name):x.key;
   if(!catalog.has(key))catalog.set(key,[]);
   catalog.get(key).push(x);
  }
  const findCost=(name,category)=>{
   const key=keyOf(name),list=catalog.get(key)||[],manual=costs.get(key),specific=category?list.filter(x=>x.category===category):[],matches=specific.length?specific:list;
   const rates=new Set(matches.map(x=>x.units)),hit=manual||(rates.size===1?matches[0]:null);
   const ambiguous=!manual&&rates.size>1;
   const problem=hit?'':ambiguous
    ?'「'+name+'」有多档成本（'+matches.map(x=>x.category+' '+new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6}).format(x.units/1000000)+' 元/件').join('、')+'），未确定适用分类；请在「商品成本设置」录入该商品应使用的单件成本，生效日期不晚于 '+day
    :'截至 '+day+'，成本库未找到「'+name+'」的'+(exact?'完整名称及规格匹配的':'')+'单件成本；请在「商品成本设置」录入该名称及成本，生效日期不晚于 '+day;
   // Keep the already confirmed double-combo grouping, but only after each complete label has its own cost.
   const combo=productKey(name),groupKey=exact&&hit&&combo.startsWith('双拼:')?combo+':'+hit.units:key;
   const label=list[0]?.name||manual?.name||name;
   return {key:groupKey,name:this.jd?jdCostName(label):label,hit,ambiguous,problem};
  };
  const productCost=(item,category)=>{
   const parent=findCost(item.name,category);
   if(!item.components?.length)return parent;
   let units=0,complete=true,ambiguous=false;const problems=[],descriptions=[];
   item.components=item.components.map(c=>{
    const resolved=findCost(c.name,category),unit=resolved.hit;
    if(!unit){complete=false;ambiguous ||= resolved.ambiguous;problems.push('套餐「'+item.name+'」组成商品'+resolved.problem)}
    else units+=unit.units*c.quantity;
    descriptions.push(c.name+' × '+c.quantity+'（'+(unit?'单件成本 '+(unit.units/1000000).toFixed(6).replace(/\.?0+$/,'')+' 元':'缺成本')+'）');
    const key=keyOf(c.name),p=componentSummary.get(key)||{name:c.name,quantity:0,units:0,complete:true,unit:unit?unit.units/10000:null,parents:new Set(),notes:new Set()};
    p.quantity+=c.quantity*item.quantity;p.parents.add(item.name);
    if(unit){p.units+=unit.units*c.quantity*item.quantity;if(p.unit!==unit.units/10000)p.unit=null}else{p.complete=false;p.notes.add(resolved.problem)}
    componentSummary.set(key,p);
    return {...c,unit:unit?unit.units/10000:null,cost:unit?unit.units*c.quantity/10000:null,problem:resolved.problem};
   });
   if(!Number.isSafeInteger(units)){complete=false;problems.push('套餐组成成本超出可核算范围，请核对数量和单件成本。')}
   return {...parent,key:keyOf(item.name),hit:complete?{units}:null,ambiguous,problem:problems.join('；'),bundleNote:'按每套组成计成本：'+descriptions.join('、')+'。不再叠加套餐总成本。'};
  };
  const blocked=new Set(this.issues(store,day).map(x=>x.id).filter(Boolean));
  let total=0,actualOrders=0,estimatedOrders=0,incomeOrders=0,incomeTotal=0,multi=0,actual=0,estimated=0,unknown=0,excluded=0,unmatched=0;
  for(const r of this.db.prepare("SELECT id,time,items,actual,estimated FROM orders WHERE store=? AND day=? ORDER BY COALESCE(json_extract(items,'$.serial'),0) DESC,time DESC,id DESC").iterate(store,day)){
   if(blocked.has(r.id))continue;
   const payload=JSON.parse(r.items),status=payload.status||'',storedItems=Array.isArray(payload)?payload:payload.items;
   const savedItems=this.jd?storedItems.map(item=>({...item,name:jdProductName(item.name)})):storedItems,multiItem=savedItems.length>1;
   let items=savedItems;
   // Recalculate persisted complete breakdowns under the current allocation rule.
   if(payload.billing||savedItems.every(x=>Number.isSafeInteger(x.listed)&&Number.isSafeInteger(x.packing)&&Number.isSafeInteger(x.expense))){
    const fieldTotal=name=>savedItems.every(x=>Number.isSafeInteger(x[name]))?savedItems.reduce((sum,x)=>sum+x[name],0):null;
    const packing=payload.billing?payload.billing.packaging:fieldTotal('packing');
    const expenses=payload.billing?payload.billing.expenses:fieldTotal('expense');
    const amounts=savedItems.map(x=>({...x,lineTotal:x.lineTotal??x.listed}));
    const calculated=allocation(amounts,packing,expenses,r.estimated===null?r.actual:null,r.estimated);
    items=savedItems.map((x,i)=>{
     const {basis,listed,packing,expense,net,...product}=x;
     return {...product,...calculated?.[i]};
    });
   }
   const excludedStatus=/退款|取消/.test(status);
   if(excludedStatus)excluded++;
   if(multiItem)multi++;
   if(!excludedStatus&&r.actual!==null){actualOrders++;actual+=r.actual}
   if(!excludedStatus&&r.estimated!==null){estimatedOrders++;estimated+=r.estimated}
   const income=excludedStatus?null:r.estimated;
   const incomeSource=income===null?'':'预计收入';
   if(income!==null){incomeOrders++;incomeTotal+=income}
   const distributed=income!==null&&items.every(x=>x.basis&&Number.isSafeInteger(x.net))&&items.reduce((sum,x)=>sum+x.net,0)===income;
   const check=incomeCheck(items,payload.billing,income,distributed,excludedStatus),costProblems=new Set(),incomeNoted=new Set();
   if(income!==null&&multiItem&&!distributed)unmatched++;
   let cost=0,complete=true;
   for(const x of excludedStatus?[]:items){
    const {key,name,hit:unit,ambiguous,problem,bundleNote}=productCost(x,payload.category);
    if(!products.has(key))products.set(key,{name,quantity:0,attributable:0,calculated:0,actualComplete:true,calculatedComplete:true,hasEstimate:false,mixed:0,unmatched:0,costUnits:0,costComplete:true,unit:unit?unit.units/10000:null,since:unit?.since??null,costAmbiguous:false,costNotes:new Set(),bundleNotes:new Set(),incomeNotes:new Map()});
    const p=products.get(key);p.quantity+=x.quantity;
    if(bundleNote)p.bundleNotes.add(bundleNote);
    if(unit){cost+=unit.units*x.quantity;p.costUnits+=unit.units*x.quantity;if(p.unit!==unit.units/10000)p.unit=null}
    else{complete=false;p.costComplete=false;p.costAmbiguous ||= ambiguous;costProblems.add(problem);p.costNotes.add(problem)}
    const net=distributed?x.net:!multiItem?income:null;
    if(net!==null){p.calculated+=net;p.hasEstimate=true}
    else{
     p.calculatedComplete=false;
     if(!incomeNoted.has(key)){
      incomeNoted.add(key);if(multiItem&&income!==null)p.unmatched++;
      const issue=p.incomeNotes.get(check.reason)||{count:0,ids:[]};
      issue.count++;if(issue.ids.length<3)issue.ids.push(r.id);p.incomeNotes.set(check.reason,issue);
     }
    }
    if(distributed&&x.basis==='actual')p.attributable+=x.net;
    else if(!multiItem&&r.actual!==null)p.attributable+=r.actual;
    else p.actualComplete=false;
    if(multiItem)p.mixed++;
   }
   if(!complete)unknown++;
   cost/=10000;
   if(all||(total>=offset&&orders.length<limit))orders.push({id:r.id,serial:sequence(payload.serial),label:label(this.platform,payload.serial),manual:!!payload.manual,time:r.time,items,status,allocationStatus:check.state,costStatus:excludedStatus?'退款/取消待核对':complete?'成本已齐':'成本待补齐',explanation:[payload.manual?'人工补录，'+payload.repairedAt:'',...costProblems,check.reason].filter(Boolean).join('；'),distributed:distributed&&!excludedStatus,actual:r.actual,estimated:r.estimated,income,incomeSource,incomeProfit:complete&&income!==null?income-cost:null,cost:complete&&!excludedStatus?cost:null,profit:complete&&!excludedStatus&&r.actual!==null?r.actual-cost:null,estimatedProfit:complete&&!excludedStatus&&r.estimated!==null?r.estimated-cost:null});
   total++;
  }
  return {costMatching:exact?'exact':'legacy',total,actualOrders,estimatedOrders,incomeOrders,incomeTotal,multi,actual,estimated,unknown,excluded,unmatched,orders,components:[...componentSummary.values()].map(({units,parents,notes,...c})=>({...c,cost:c.complete?units/10000:null,parents:[...parents].join('、'),explanation:[...notes].join('；')})),products:[...products.values()].sort((a,b)=>b.quantity-a.quantity||a.name.localeCompare(b.name,'zh-CN')).map(p=>{
   const cost=p.costComplete?p.costUnits/10000:null,actual=p.actualComplete?p.attributable:null;
   const income=p.calculatedComplete?p.calculated:null,expected=p.hasEstimate?income:null;
   const incomeSource=income===null?'':'预计收入';
   const incomeProfit=cost!==null&&income!==null?income-cost:null;
   const {costNotes,bundleNotes,incomeNotes,...product}=p;
   const explanation=[...costNotes,...bundleNotes,...[...incomeNotes].map(([reason,issue])=>issue.count+' 单'+(issue.ids.length?'（订单 '+issue.ids.join('、')+(issue.count>issue.ids.length?' 等':'')+'）':'')+'：'+reason)].join('；');
   return {...product,cost,actual,income,incomeSource,incomeProfit,unitProfit:incomeProfit!==null&&p.quantity>0?incomeProfit/p.quantity:null,explanation,expected,profit:cost!==null&&actual!==null?actual-cost:null,expectedProfit:cost!==null&&expected!==null?expected-cost:null};
  })};
 }
 close(){this.db.close()}
}
module.exports={Orders,validate,dayCN,validDay,validShop};
