const {Orders}=require('./orders.cjs');
const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs');
const {label}=require('./capture-issues.cjs');
const yuan=c=>c===null?null:c/100;
function exportXls(db,store,day,platformName='美团',brandName=''){
 const XLSX=require('xlsx'),book=XLSX.utils.book_new(),r=db.summary(store,day,{all:true}),issues=db.issues(store,day),audit=db.captureState(store,day);
 const countWarning=audit?.status==='matched'?'':audit?'订单数量待核对：网页 '+(audit.expected??'未识别')+' 单，已录入 '+r.total+' 单，待补齐 '+issues.length+' 单，差额 '+(audit.difference??'未核验')+'。':'未记录网页总订单数，采集完整性尚未核验。';
 const orderLabel=o=>label(platformName.includes('淘宝')?'taobao':platformName.includes('京东')?'jd':'meituan',o.serial);
 const sheet=(name,heads,rows,widths,totals=[],scopeNote='')=>{
  for(let i=0;i<Math.max(rows.length,1);i+=60000){
   const part=rows.slice(i,i+60000),labels=[],values=[],notes=[...(scopeNote?[scopeNote]:[]),...(issues.length?['部分数据：另有 '+issues.length+' 笔订单商品未读全，未计入本表合计，请查看待补齐订单']:[]),...(countWarning?[countWarning]:[])];
   const valueRow=part.length+4;
   const sum=col=>Number(part.reduce((n,row)=>n+(Number.isFinite(row[col])?row[col]:0),0).toFixed(6));
   labels[0]=rows.length>60000?'本页合计项目':'合计项目';values[0]='合计结果';
   for(const t of totals){
    const expected=part.filter(row=>!t.exclude||!t.exclude(row)).length;
    const known=part.filter(row=>Number.isFinite(row[t.col])).length;
    const missing=expected-known;
    labels[t.col]=t.label+(missing>0?'（已知部分）':'');
    if(t.numerator!==undefined){
     labels[t.col]=t.label;
     const complete=part.every(row=>Number.isFinite(row[t.numerator]));
     const denominator=sum(t.denominator),ready=complete&&denominator>0;
     values[t.col]=ready?sum(t.numerator)/denominator:null;
     if(!complete)notes.push(t.label+'需补齐全部对应金额后计算');
    }else{
     const empty=known===0&&expected>0;
     values[t.col]=empty?null:sum(t.col);
     if(missing>0)notes.push(t.label+'缺 '+missing+' 行，合计只包含已知数值');
    }
   }
   const contents=[heads,...part];
   if(totals.length)contents.push([],labels,values,['合计范围为本页明细。'+(notes.length?notes.join('。')+'。':'')]);
   const s=XLSX.utils.aoa_to_sheet(contents,{dense:true});
   if(totals.length){
    for(const row of s['!data'])for(const cell of row||[]){
     if(cell?.t==='n')cell.z='#,##0.00####;[Red]-#,##0.00####';
    }
    s['!merges']=[{s:{r:valueRow,c:0},e:{r:valueRow,c:heads.length-1}}];
    for(const t of totals){
     if(t.count||t.percent)for(let row=1;row<valueRow;row++){
      if(s['!data'][row]?.[t.col]?.t==='n')s['!data'][row][t.col].z=t.percent?'0.00%;[Red]-0.00%':'#,##0';
     }
    }
   }
   s['!cols']=widths.map((wch,col)=>{
    const labelWidth=[...String(labels[col]||'')].reduce((n,ch)=>n+(ch.charCodeAt(0)>255?2:1),0)+2;
    return {wch:Math.max(wch,labelWidth)};
   });
   XLSX.utils.book_append_sheet(book,s,i?name+'-'+(1+i/60000):name);
  }
 };
 sheet('商品汇总',['商品名称','今日售出数量总计','实收金额（元）','该商品总实际成本（元）','商品毛利（元）','毛利率','单个商品毛利（元）','收入来源','单件成本（元）','说明 / 补齐办法'],r.products.map(p=>[
  p.name,p.quantity,yuan(p.income),yuan(p.cost),yuan(p.incomeProfit),p.incomeProfit!==null&&p.income>0?p.incomeProfit/p.income:null,yuan(p.unitProfit),p.incomeSource,yuan(p.unit),p.explanation
 ]),[34,22,25,28,25,20,27,18,27,80],[
  {col:1,label:'销量合计（件）',count:true},{col:2,label:'实收合计（元）'},
  {col:3,label:'实际成本合计（元）'},{col:4,label:'商品毛利合计（元）'},
  {col:5,label:'总体毛利率',numerator:4,denominator:2,percent:true},
  {col:6,label:'平均单个商品毛利（元）',numerator:4,denominator:1},
  {col:8,label:'平均单件成本（元）',numerator:3,denominator:1}
 ]);
 sheet('整单核算',['平台订单','下单时间','商品及件数','实收金额（元）','整单成本（元）','整单毛利（元）','收入来源','平台预计收入（元）','实际结算（元）','金额分摊',platformName+'订单状态','成本核对','说明 / 补齐办法'],r.orders.map(o=>[
  orderLabel(o),day+' '+o.time,o.items.map(p=>p.name+' × '+p.quantity+(p.components?.length?'【每套：'+p.components.map(c=>c.name+' × '+c.quantity).join('、')+'】':'')).join('\n'),yuan(o.income),yuan(o.cost),yuan(o.incomeProfit),o.incomeSource,yuan(o.estimated),yuan(o.actual),
  o.allocationStatus,o.status||'未采到',o.costStatus,o.explanation
 ]),[28,24,45,25,27,27,18,30,30,24,20,20,80],[
  ...[3,4,5].map((col,i)=>({col,label:['整单实收合计（元）','整单成本合计（元）','整单毛利合计（元）'][i],exclude:row=>/退款|取消/.test(row[10])})),
  {col:7,label:'平台预计收入合计（元）'},{col:8,label:'实际结算合计（参考，元）'}
 ],'经营实收、成本和毛利合计按经营口径排除退款或取消订单。平台预计收入和实际结算合计保留原始参考金额');
 sheet('商品分摊明细',['平台订单','商品名称','件数','商品小计（元）','打包费收入分摊（元）','平台支出分摊（元）','分摊实收（元）','对账口径'],r.orders.flatMap(o=>o.distributed?o.items.map(p=>[
  orderLabel(o),p.name,p.quantity,yuan(p.listed),yuan(p.packing),yuan(p.expense),yuan(p.net),o.incomeSource
 ]):[]),[28,34,22,25,29,29,25,18],[
  {col:2,label:'数量合计（件）',count:true},{col:3,label:'商品金额合计（元）'},
  {col:4,label:'打包费收入合计（元）'},{col:5,label:'平台支出合计（元）'},
  {col:6,label:'分摊实收合计（元）'}
 ],'本表合计只包含本表已展示的分摊明细。单商品直接归集或待补齐分摊的订单，请查看整单核算');
 sheet('口径说明',['项目','内容'],[['门店',store],['数据日期',day],['已采订单',r.total],['按预计收入计入实收的订单',r.incomeOrders],['待复核分摊',r.unmatched],['实收口径',platformName+'按平台预计收入计为经营实收，实际结算额仅留作参考；缺预计收入时留空。'],['打包费收入','商品金额加上按比例分摊的打包费收入，再扣平台支出得到实收。实收合计已经包含打包费收入。'],['成本口径','商品成本取成本库单件成本乘销量。商品毛利为实收减商品成本。'],['合计口径','三张数据表按本页明细求和，每列下方标明项目。未齐列标记已知部分。单个毛利和单件成本按总额除以总销量计算加权平均。合计随每次导出重新计算。'],['多商品订单','打包费按商品金额比例计入各商品收入，全部支出按含打包费的商品金额比例扣除；与整单预计收入一致后才计入各商品。整单收入和成本齐全时，整单毛利仍可计算。'],['商品毛利','商品实收减已设置的单件成本乘销量；缺失留空。'],['毛利率','商品毛利除以实收金额，显示为百分比。总体毛利率为毛利合计除以实收合计。实收为零或数据未齐时留空。'],['单个商品毛利','商品毛利除以今日售出数量总计；这是当日每件平均毛利。收入或成本未齐时留空。'],['已送达',platformName+'配送状态，金额分摊和成本是否齐全请分别查看对应列。'],['分摊已对齐','各商品分摊收入合计等于整单预计收入；商品成本仍需单独核对。'],['单商品归集','整单收入直接归给唯一商品。'],['补齐成本','按说明中的商品名称和规格录入每件成本，生效日期不晚于订单日期。保存后重算。'],['补齐金额明细','按说明中的订单编号，在平台展开商品金额和费用明细后重新采集；旧记录缺原始金额时需要重采以定位原因。'],['退款取消','明确显示退款、取消的订单保留在明细，不计商品销量和毛利，需人工复核。'],['采集范围','已采到的'+platformName+'订单页面；缺失留空。']], [30,95]);
 sheet('采集状态',['项目','内容'],[['完整性',issues.length?'部分数据，待补齐订单未计入合计':countWarning||'订单数量已对齐'],['网页总订单数',audit?.expected??'未识别'],['已录入订单数',r.total],['待补齐订单',issues.length],['订单差额',audit?.difference??'未核验'],['数量核对状态',audit?.status??'unverified'],['核对时间',audit?.at??'未核对'],['流水号','平台每日流水号，缺失时不推算。按流水号倒序排列。'],['人工补录','带人工补录标记的订单使用人工核对明细，后续普通采集不会覆盖该明细。']], [30,95]);
 if(issues.length)sheet('待补齐订单',['平台订单','下单时间','所在页','具体原因','已读商品','补齐方法'],issues.map(x=>[orderLabel(x),x.time,x.page,x.reason,x.products.map(p=>p.name+' × '+(p.quantity??'未读到')).join(' / '),'进入软件「订单与毛利 → 待补齐订单」核对后补录，或重新采集']),[28,20,12,85,60,85]);
 if(brandName)sheet('品牌信息',['项目','内容'],[['所属品牌',brandName],['成本库口径','使用门店所属品牌的商品成本，与其他品牌的同名商品成本分别保存。']], [26,95]);
 const bundleRows=r.orders.flatMap(o=>/退款|取消/.test(o.status)?[]:o.items.flatMap(p=>(p.components||[]).map(c=>[orderLabel(o),p.name,c.name,p.quantity*c.quantity,yuan(c.unit),yuan(c.cost===null?null:c.cost*p.quantity),c.problem||'每套 '+c.quantity+' 件 × '+p.quantity+' 套'])));
 if(bundleRows.length)sheet('套餐成本明细',['平台订单','套餐名称','组成商品','使用数量','单件成本（元）','实际成本（元）','说明 / 补齐办法'],bundleRows,[28,36,44,18,24,24,80],[{col:3,label:'使用数量合计'},{col:4,label:'平均单件成本（元）',numerator:5,denominator:3},{col:5,label:'组成成本合计（元）'}],'套餐组成成本已经计入整单及商品成本。本表只作成本拆解，不叠加套餐总成本，不重复记录收入。');
 return XLSX.write(book,{bookType:'biff8',type:'buffer'});
}
if(parentPort){
 const {file,costFile,platform,platformName,brandName,dest,store,day}=workerData,db=new Orders(file,{readOnly:true,costFile,platform}),temp=dest+'.tmp';
 try{fs.writeFileSync(temp,exportXls(db,store,day,platformName,brandName));fs.renameSync(temp,dest);parentPort.postMessage({ok:true})}
 catch(e){try{fs.unlinkSync(temp)}catch{}parentPort.postMessage({ok:false,error:['EPERM','EBUSY','EACCES'].includes(e.code)?'表格正被占用，请关闭 Excel 后再更新。':'订单表生成失败：'+e.message})}
 finally{db.close()}
}
module.exports={exportXls};
