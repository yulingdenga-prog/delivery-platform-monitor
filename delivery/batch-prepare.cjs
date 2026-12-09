// Only navigation, order-list search filters and calendar dates are changed.
function prepare(platform,{day,today,allowNavigation=true,allowNavigate=true}){
 const text=e=>(e?.innerText||'').trim(),norm=s=>String(s||'').replace(/[\s:：]/g,''),visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[hidden],[aria-hidden="true"]');
 const all=(root,selector)=>[...root.querySelectorAll(selector)].filter(visible);
 const labelCache=new WeakMap();
 const labels=(root,value)=>{
  if(!labelCache.has(root)){
   const nodes=[],walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
   for(let n,i=0;(n=walker.nextNode())&&i++<30000;)if(n.textContent.trim())nodes.push(n);
   labelCache.set(root,nodes);
  }
  const matches=[...new Set(labelCache.get(root).filter(n=>norm(n.textContent)===value).map(n=>n.parentElement).filter(e=>visible(e)&&norm(text(e))===value))];
  return matches.filter(e=>!matches.some(c=>c!==e&&e.contains(c)));
 };
 const clickOne=(root,value)=>{
  let matches=labels(root,value);
  if(!matches.length)matches=all(root,'[title],[aria-label]').filter(e=>[e.title,e.getAttribute('aria-label')].some(v=>norm(v)===value));
  if(matches.length!==1)return false;matches[0].click();return true;
 };
 const root=document.body;if(!root)return {wait:true};
 if(platform==='taobao'&&(!innerWidth||!innerHeight))return {wait:true};
 const short=text(root).slice(0,20000);
 if(/滑动解锁|向右滑动验证|证明你不是机器人|安全验证|身份验证/.test(short))return {blocked:true,reason:'平台要求身份验证。请打开该平台手动完成验证后，再点一键采集。'};
 if(/(?:登录|signin|passport)/i.test(location.pathname)||/^(?:login|passport|epassport)\./.test(location.hostname))return {blocked:true,reason:'登录已失效，请先在该平台登录当前门店。'};
 const hasList=platform==='jd'?location.origin==='https://store.jddj.com'&&/^\/plus\/order\/all\/?$/.test(location.pathname):
  platform==='taobao'?/\/order__querying\/?$/.test(location.pathname)||!!document.querySelector('[class*="details-wrapper-title__"]'):
  location.pathname==='/new_fe/orderbusiness'||/订单编号|共\s*0\s*单|暂无(?:相关)?订单|无符合条件的订单/.test(short)||!!document.querySelector('[class*="cart-item_"]');
 if(!hasList){
  if(!allowNavigation)return platform==='meituan'&&clickOne(root,'全部订单')?{changed:true}:{wait:true};
  for(const value of platform==='taobao'?['订单查询']:platform==='meituan'?['全部订单','订单管理']:['全部订单'])if(clickOne(root,value))return {changed:true};
  if(!allowNavigate)return {wait:true};
  if(platform==='jd')return {url:'https://store.jddj.com/plus/order/all'};
  if(platform==='meituan'&&location.pathname==='/'){
   const route=new URL(location.origin+'/');
   for(const key of ['time','region_id','region_version']){const value=new URLSearchParams(location.search).get(key);if(value)route.searchParams.set(key,value)}
   route.hash='/new_fe/orderbusiness#/order/history';
   return {url:route.href};
  }
  if(platform==='taobao'){
   const shop=location.pathname.match(/^\/app\/shop\/\d+/)?.[0];
   if(shop)return {url:location.origin+shop+'/order__querying#app.shop.order.querying'};
  }
  return {wait:true,reason:'请先在该平台登录，并进入订单列表。'};
 }
 const findFilter=value=>{
  for(const label of labels(root,value))for(let e=label.parentElement,i=0;e&&i<4;e=e.parentElement,i++){
   if(text(e).length>=850)continue;
   if(value==='下单时间'){
    const inputs=[...e.querySelectorAll('input')],dates=inputs.flatMap(x=>x.value.match(/\d{4}[-/]\d\d[-/]\d\d/g)||[]);
    if(dates.length>=2||inputs.filter(x=>/日期|开始|结束|date/i.test(x.placeholder||'')).length>=2)return e;
   }else if(e.querySelector('input')||labels(e,'全部').length)return e;
  }
  return null;
 };
 for(const filterName of ['订单状态','订单标签','订单类型','订单来源']){
 const status=findFilter(filterName);
 if(status){
  const candidates=labels(status,'全部'),selected=e=>{
   for(let x=e,i=0;x&&status.contains(x)&&i<4;x=x.parentElement,i++)if(x.matches('[aria-selected="true"],[aria-checked="true"],:checked')||/(?:^|[-_\s])(?:active|actived|checked|selected)(?:$|[-_\s])/i.test(String(x.className))||x.querySelector('input:checked'))return true;
   return false;
  };
  if(candidates.length===1&&!selected(candidates[0])){candidates[0].click();return {changed:true}}
 }
 }
 const dateFilter=findFilter('下单时间');
 if(!dateFilter)return {wait:true,reason:'订单列表尚未完整显示，请打开该平台等待加载，并核对单日日期后重试。'};
 const dateInputs=all(dateFilter,'input').filter(e=>/^\d{4}[-/]\d\d[-/]\d\d/.test(e.value)||/日期|开始|结束|date/i.test(e.placeholder||''));
 const values=dateInputs.flatMap(e=>e.value.match(/\d{4}[-/]\d\d[-/]\d\d/g)||[]).map(s=>s.replace(/\//g,'-'));
 if(values.length!==2||values.some(s=>s!==day)){
  const distance=Math.round((Date.parse(today)-Date.parse(day))/86400000);
  for(const word of distance===0?['今日','今天']:distance===1?['昨日','昨天']:[])if(clickOne(dateFilter,word))return {changed:true};
  // Editable date inputs use the framework's native input event; readonly pickers use calendar controls.
  const editable=dateInputs.find(e=>!e.readOnly&&!e.disabled&&e.value!==day);
  if(editable){
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(editable,day);
   editable.dispatchEvent(new Event('input',{bubbles:true}));editable.dispatchEvent(new Event('change',{bubbles:true}));
   editable.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true}));editable.blur();return {changed:true};
  }
  const dateName=v=>{const m=String(v||'').match(/^(\d{4})[-/年]\s*(\d{1,2})[-/月]\s*(\d{1,2})日?$/);return m?m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'):''};
  let cell=all(root,'td[title],td[aria-label],[role="gridcell"],[data-date]').filter(e=>!e.matches('.disabled,.is-disabled,[aria-disabled="true"]')&&[e.title,e.getAttribute('aria-label'),e.getAttribute('data-date')].some(v=>dateName(v)===day));
  if(!cell.length){
   const panels=all(root,'.el-date-range-picker__content,.el-date-picker');
   for(const panel of panels){
    const head=panel.querySelector('.el-date-range-picker__header,.el-date-picker__header'),ym=text(head).match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    if(ym&&ym[1]+'-'+ym[2].padStart(2,'0')===day.slice(0,7))cell.push(...all(panel,'td.available').filter(e=>!e.matches('.prev-month,.next-month,.disabled')&&text(e)===String(Number(day.slice(8)))));
   }
  }
  if(cell.length===1){cell[0].click();return {changed:true}}
  const input=dateInputs.find(e=>e.value!==day)||dateInputs[0];
  if(input&&document.activeElement!==input){input.click();return {changed:true}}
  return {blocked:true,reason:'日期尚未设置为 '+day+'。请在该平台选择该单日，再重新一键采集。'};
 }
 for(const panel of all(root,'.el-picker-panel,.ant-picker-panel,.cook-picker-panel'))if(clickOne(panel,'确定'))return {changed:true};
 const searchInputs=all(root,'input[placeholder*="订单编号"],input[placeholder*="订单号"],input[placeholder*="流水号"],input[placeholder*="商品名称"]');
 const search=searchInputs.find(e=>e.value&&!e.readOnly&&!e.disabled);
 if(search){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'');search.dispatchEvent(new Event('input',{bubbles:true}));search.dispatchEvent(new Event('change',{bubbles:true}));return {changed:true}}
 const queryKey=Symbol.for('jfc.batch.query'),signature=day+'|'+location.pathname;
 if(window[queryKey]!==signature){
  const queryRoot=dateFilter.closest('form')||dateFilter.parentElement;
  for(const word of ['查询','搜索'])if(clickOne(queryRoot,word)){window[queryKey]=signature;return {changed:true}}
 }
 return {ready:true};
}
const prepareScript=(platform,args)=>'('+prepare.toString()+')('+JSON.stringify(platform)+','+JSON.stringify(args)+')';
module.exports={prepareScript};
