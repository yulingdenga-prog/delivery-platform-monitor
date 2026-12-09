const metrics=[
 '营业额','实收金额','预计收入','商家实收','净收入','营业收入','交易金额','成交金额','支付金额','商品销售额','销售额','订单金额','有效订单','有效订单数','总订单数','订单量','订单数','完成订单数','已完成订单','支付订单数','成交订单数','退款订单数','取消订单数','无效订单数','退款金额','退款率','客单价','曝光人数','曝光次数','曝光量','进店人数','进店次数','访问人数','访客数','下单人数','支付人数','进店转化率','下单转化率','支付转化率','复购率','配送费','平台服务费','活动补贴','商家补贴','推广花费','推广消耗','广告消耗'
];
const LABEL=new RegExp('^('+metrics.join('|')+')(?:[(（](元|%|人|次|单)[)）])?$');
const VALUE=/^[¥￥]?\s*[+-]?(?:\d{1,3}(?:[,，]\d{3})+|\d+)(?:\.\d{1,4})?\s*(?:万|亿)?(?:%|元|人|次|单)?$/;
function collectDOM(terms,valueSource){
 const base='(?:'+terms.join('|')+')', label=new RegExp('^'+base+'(?:[(（](?:元|%|人|次|单)[)）])?$'), inline=new RegExp('^('+base+'(?:[(（](?:元|%|人|次|单)[)）])?)\\s*[:：]?\\s+(.+)$'), value=new RegExp(valueSource);
 const blocked='form,input,textarea,select,script,style,template,[hidden],[aria-hidden="true"],nav,footer,thead,[role="columnheader"]';
 const privateRow=/订单编号|订单号|收货|收件|顾客电话|联系方式|手机号|身份证|支付流水|买家昵称|骑手电话/;
 const visible=e=>e&&e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest(blocked);
 const clean=s=>String(s||'').replace(/\u00a0/g,' ').trim();
 const data=[],seen=new Set();
 const add=(k,v)=>{k=k.replace(/\s+/g,'');v=clean(v);const key=k+'='+v;if(label.test(k)&&value.test(v)&&!seen.has(key)&&data.length<200){seen.add(key);data.push({label:k,raw:v})}};
 if(!document.body)return {rows:data};
 const headings=[...document.querySelectorAll('h1,h2,[role="heading"]')].filter(visible).map(e=>e.innerText).join(' ');
 if(/登录|登陆|身份验证|安全验证/.test(headings)&&document.querySelector('input[type="password"],input[autocomplete="one-time-code"]'))return {rows:data,login:true};
 // Read rendered leaf text, bounded local cards and explicit totals only.
 const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
 for(let n, count=0;(n=walker.nextNode())&&count++<22000;){
  const t=clean(n.textContent);if(!t||t.length>78)continue;
  const m=t.match(inline)||t.match(new RegExp('^('+base+'(?:[(（](?:元|%|人|次|单)[)）])?)\\s*[:：]\\s*(.+)$'));
  const k=t.replace(/\s+/g,'');if(!m&&!label.test(k))continue;
  const e=n.parentElement;
  if(!visible(e)||e.closest('table,tr,[role="row"]'))continue;
  if(m){add(m[1],m[2]);continue}
  for(let a=e,i=0;a&&a!==document.body&&i<4;a=a.parentElement,i++){
   if(!visible(a))break;
   const v=clean(a.innerText);if(v.length>190||privateRow.test(v))break;
   const parts=v.split(/\n/).map(clean).filter(Boolean);
   if(parts[0]?.replace(/\s+/g,'')!==k)continue;
   // Multiple numeric lines can be current and comparison values: skip that card.
   const values=parts.slice(1).filter(x=>value.test(x));
   if(values.length===1){add(k,values[0]);break;}
   if(values.length>1)break;
  }
 }
 for(const table of [...document.querySelectorAll('table')].slice(0,40)){
  if(!visible(table))continue;
  const head=table.tHead?.rows;if(head?.length!==1)continue;
  const headers=[...head[0].cells].map(c=>clean(c.innerText).replace(/\s+/g,''));
  if(privateRow.test(headers.join(' '))||[...head[0].cells].some(c=>c.colSpan!==1||c.rowSpan!==1))continue;
  for(const row of [...table.rows].slice(0,400)){
   if(!visible(row)||row.cells.length!==headers.length||[...row.cells].some(c=>c.colSpan!==1||c.rowSpan!==1))continue;
   if(!/^(合计|总计|汇总|全部门店)$/.test(clean(row.cells[0].innerText)))continue;
   headers.forEach((h,i)=>add(h,row.cells[i].innerText));
  }
 }
 return {rows:data};
}
const script='('+collectDOM.toString()+')('+JSON.stringify(metrics)+','+JSON.stringify(VALUE.source)+')';
function normalize(label,raw){
 const m=String(label).match(LABEL);raw=String(raw).trim();
 if(!m||raw.length>32||!VALUE.test(raw)||/\d{8,}/.test(raw.replace(/[,，]/g,'')))return null;
 return {label:m[1],raw,unit:m[2]||''};
}
function merge(frames){
 const groups=new Map();
 for(const f of frames)for(const row of (Array.isArray(f?.rows)?f.rows:[]).slice(0,200)){
  const x=normalize(row?.label,row?.raw);if(!x)continue;
  if(!groups.has(x.label))groups.set(x.label,new Map());
  const v=groups.get(x.label);const key=x.raw.replace(/[¥￥,，\s]/g,'');
  if(!v.has(key)||x.unit)v.set(key,x);
 }
 const rows=[],ambiguous=[];
 for(const [label,values] of groups)if(values.size===1)rows.push([...values.values()][0]);else ambiguous.push(label);
 return {rows,ambiguous};
}
module.exports={script,merge,normalize};
