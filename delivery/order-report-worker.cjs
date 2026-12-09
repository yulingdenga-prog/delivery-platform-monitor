const fs=require('node:fs'),path=require('node:path');
const {parentPort,workerData}=require('node:worker_threads');
const XLSX=require('xlsx');

function readWorkbook(source){
 if(source.size>64*1024*1024)throw Error('订单表过大，请拆分后再试。');
 const fd=fs.openSync(source.file,'r');
 let bytes;
 try{
  const check=()=>{const stat=fs.fstatSync(fd);return stat.size===source.size&&stat.mtimeMs===source.modified};
  if(!check())throw Error('表格已更新，请刷新列表后重新选择。');
  bytes=fs.readFileSync(fd);
  if(!check())throw Error('表格已更新，请刷新列表后重新选择。');
 }finally{fs.closeSync(fd)}
 const book=XLSX.read(bytes,{type:'buffer',dense:true,cellNF:true});
 if(!book.Sheets['整单核算']||!book.Sheets['商品汇总'])throw Error('这个文件缺少订单表所需的工作表。');
 return book;
}

function preview(source,sheetName,requestedOffset){
 const book=readWorkbook(source),name=book.SheetNames.includes(sheetName)?sheetName:'商品汇总';
 const sheet=book.Sheets[name],data=sheet['!data']||[];
 const columns=Math.min(32,XLSX.utils.decode_range(sheet['!ref']||'A1').e.c+1);
 const display=row=>Array.from({length:columns},(_,i)=>row?.[i]?.v==null?'':XLSX.utils.format_cell(row[i]));
 const total=Math.max(data.length-1,0),offset=Math.min(requestedOffset,Math.max(0,Math.ceil(total/30)*30-30));
 const rows=Array.from({length:Math.min(30,total-offset)},(_,i)=>display(data[offset+i+1]));
 return {sheets:book.SheetNames,name,header:display(data[0]),rows,total,offset};
}

const amountHeaders=['实收金额（元）','整单成本（元）','整单毛利（元）'];
function stats(book){
 let orders=0,excluded=0;
 const amounts=amountHeaders.map(()=>({sum:0,known:0,missing:0}));
 for(const name of book.SheetNames.filter(n=>/^整单核算(?:-\d+)?$/.test(n))){
  const data=book.Sheets[name]['!data']||[],headers=(data[0]||[]).map(cell=>cell?.v);
  const columns=amountHeaders.map(label=>headers.indexOf(label));
  const status=headers.findIndex(label=>typeof label==='string'&&label.endsWith('订单状态'));
  if(!['订单编号','平台订单'].includes(headers[0])||columns.includes(-1)||status<0)throw Error('整单核算列名无法识别，请从「订单与毛利」重新生成 XLS。');
  for(const row of data.slice(1)){
   if(!/^\d{8,30}$|^(?:美团|淘宝|京东)(?:第\d+单|订单（流水号未采到）)$/.test(String(row?.[0]?.v||'')))continue;
   orders++;
   if(/退款|取消/.test(String(row[status]?.v||''))){excluded++;continue}
   columns.forEach((col,i)=>{
    const value=row[col]?.v;
    if(Number.isFinite(value)){amounts[i].sum+=value;amounts[i].known++}
    else amounts[i].missing++;
   });
  }
 }
 const state=book.Sheets['采集状态']?.['!data']||[],value=key=>state.find(row=>row?.[0]?.v===key)?.[1]?.v,captureMissing=Number(value('待补齐订单'))||0;
 const auditWarning=state.length&&value('数量核对状态')!=='matched'?'网页总数 '+(value('网页总订单数')??'未识别')+' 单，已录入 '+orders+' 单，差额 '+(value('订单差额')??'未核验')+'，数量尚未核对完成':'';
 return {orders,excluded,amounts,captureMissing,auditWarnings:auditWarning?[auditWarning]:[]};
}

function copySheets(output,book,prefix){
 for(const name of book.SheetNames){
  const source=book.Sheets[name],clean={'!data':(source['!data']||[]).map(row=>row?.map(cell=>{
   if(!cell||!['s','n','b','e','z'].includes(cell.t))return undefined;
   return {t:cell.t,v:cell.v,z:cell.z};
  }))};
  for(const key of ['!ref','!cols','!rows','!merges'])if(source[key]!=null)clean[key]=source[key];
  XLSX.utils.book_append_sheet(output,clean,(prefix+'-'+name).slice(0,31),true);
 }
}

function exportSummary(files,dest){
 const output=XLSX.utils.book_new();
 const rows=[['数据日期','门店','平台','订单总数','退款/取消单数',...amountHeaders,'毛利率','金额说明','源表生成时间','源文件']];
 const overview=XLSX.utils.aoa_to_sheet(rows,{dense:true});
 XLSX.utils.book_append_sheet(output,overview,'汇总');
 const total={orders:0,excluded:0,captureMissing:0,auditWarnings:[],amounts:amountHeaders.map(()=>({sum:0,known:0,missing:0}))};
 const figures=result=>{
  const [income,,profit]=result.amounts;
  const values=result.amounts.map(a=>!a.known&&a.missing?null:Number(a.sum.toFixed(6)));
  const notes=result.amounts.map((a,i)=>a.missing?amountHeaders[i]+'缺 '+a.missing+' 单'+(a.known?'，显示已知部分':''):'').filter(Boolean);
  if(result.captureMissing)notes.push('部分数据，'+result.captureMissing+' 笔商品未读全的订单未计入合计');
  notes.push(...result.auditWarnings);
  const rate=income.missing||profit.missing||income.sum<=0?null:profit.sum/income.sum;
  return [result.orders,result.excluded,...values,rate,notes.join('；')];
 };
 const timestamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'});
 files.forEach((file,i)=>{
  const book=readWorkbook(file),result=stats(book);
  rows.push([file.day,file.store,file.platformName,...figures(result),timestamp.format(file.modified),file.name]);
  total.orders+=result.orders;total.excluded+=result.excluded;total.captureMissing+=result.captureMissing;
  total.auditWarnings.push(...result.auditWarnings.map(note=>file.platformName+'：'+note));
  result.amounts.forEach((a,index)=>{for(const key of ['sum','known','missing'])total.amounts[index][key]+=a[key]});
  copySheets(output,book,String(i+1)+'-'+file.platformName);
 });
 rows.push([files[0].day,'','已选合计',...figures(total)]);
 XLSX.utils.sheet_add_aoa(overview,rows.slice(1),{origin:'A2'});
 for(const row of overview['!data'].slice(1)){
  for(const col of [5,6,7])if(row[col]?.t==='n')row[col].z='#,##0.00####;[Red]-#,##0.00####';
  if(row[8]?.t==='n')row[8].z='0.00%;[Red]-0.00%';
 }
 overview['!cols']=[14,34,16,12,16,19,19,19,12,65,24,58].map(wch=>({wch}));
 const temp=dest+'.tmp';
 try{
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(temp,XLSX.write(output,{bookType:'biff8',type:'buffer'}),{flag:'wx'});
  fs.renameSync(temp,dest);
 }finally{fs.rmSync(temp,{force:true})}
 return dest;
}

if(parentPort){
 const {mode,files,sheet,offset,dest}=workerData;
 try{parentPort.postMessage({ok:true,data:mode==='preview'?preview(files[0],sheet,offset):exportSummary(files,dest)})}
 catch(e){parentPort.postMessage({ok:false,error:e.code==='ENOENT'?'找不到订单表或保存目录，请刷新列表并检查设置。':e.message})}
}
