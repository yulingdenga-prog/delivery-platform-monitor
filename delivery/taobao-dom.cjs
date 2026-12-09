// Only product expansion and paging are permitted; never order modification.
const {cardSequence}=require('./capture-issues.cjs');
const {parseComponents,readComponents,unitsOf}=require('./bundle.cjs');
function inTaobao(action='read',expected={},serialOf,parseParts,readParts,productUnits){
 const tidy=s=>String(s||'').replace(/\u00a0/g,' ').trim(),text=e=>tidy(e?.innerText);
 const vis=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[hidden],[aria-hidden="true"]');
 const norm=s=>tidy(s).normalize('NFKC').replace(/[\s•·]/g,'');
 const interactionKey=Symbol.for('jfc.taobao-orders.interaction');
 if(!window[interactionKey]){window[interactionKey]={count:0};for(const name of ['pointerdown','keydown','change'])window.addEventListener(name,e=>{if(e.isTrusted)window[interactionKey].count++},true)}
 const interaction=window[interactionKey].count;
 if(expected.interaction!=null&&expected.interaction!==interaction)return {ok:false,reason:'网页内有手动操作，已暂停，请核对门店和筛选后重新启动。'};
 const root=document.body;if(!root)return {ok:false,reason:'订单页面尚未就绪。'};
 const leaves=e=>{
  const result=[],walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
  for(let n,i=0;(n=walker.nextNode())&&i++<30000;){const s=tidy(n.textContent),e=n.parentElement;if(s&&s.length<350&&vis(e)&&!e.closest('script,style,input,textarea,select,pre,[contenteditable=true]'))result.push({s,e})}
  return result;
 };
 const all=leaves(root),goods=/(\d{1,3})\s*种商品\s*[,，]\s*共\s*(\d{1,4})\s*件/;
 const idPattern=/订单(?:编号|号码|号)\s*[:：]?\s*(\d{8,30})(?!\d)/g;
 const datePattern=/下单时间\s*[:：]?\s*(?:(\d{4})[-/年])?(\d{1,2})[-/月](\d{1,2})(?:日)?\s+(\d\d:\d\d)/;
 const heads=[...root.querySelectorAll('[class*="details-wrapper-title__"]')].filter(e=>vis(e)&&goods.test(text(e)));
 const isList=!!heads.length||all.some(x=>/^(暂无订单|暂无相关订单|没有符合条件的订单)$/.test(x.s));
 if(action==='kind')return {orders:isList};
 const storeMatch=!!expected.store&&all.some(({s,e})=>[s,text(e.parentElement),e.getAttribute('title')||''].some(v=>v.length<145&&norm(v)===norm(expected.store))&&e.getBoundingClientRect().top<180&&!e.closest('form'));
 // The merchant route stays the same when the sidebar hides its text labels.
 const queryRoute=location.origin==='https://melody.shop.ele.me'&&/^\/app\/shop\/\d+\/order__querying\/?$/.test(location.pathname);
 const queryPage=queryRoute||all.some(x=>x.s==='订单查询');
 const pageError=!storeMatch?'门店未匹配：请按淘宝网页顶部的完整店名填写。':!queryPage?'请打开淘宝闪购「订单管理 → 订单查询」。':'';
 if(action==='shell')return {ok:!pageError,reason:pageError,interaction};
 if(!expected.shellVerified&&pageError)return {ok:false,reason:pageError};
 if(!isList)return {ok:false,reason:'淘宝订单查询页尚未显示订单，请等待页面内容出现后重试。'};
 if(expected.verifyDay){
  const dates=[...document.querySelectorAll('input')].filter(vis).map(e=>e.value).filter(v=>/^\d{4}[-/]\d\d[-/]\d\d$/.test(v)).map(x=>x.replace(/\//g,'-'));
  if(dates.some(d=>d!==expected.day))return {ok:false,reason:'网页日期与所选日期不一致，请只筛选 '+expected.day+' 的订单。'};
 }
 const currency=/[-−–－]?\s*[¥￥]\s*[-−–－]?\s*\d[\d,]*(?:\.\d{1,2})?/g;
 const number=/^[¥￥]?\s*\d[\d,]*(?:\.\d{1,2})?$/,qty=/^[xX×✕✖]\s*(\d{1,4})$/;
 const money=s=>{const n=Number(tidy(s).replace(/[,\s¥￥]/g,'').replace(/[−–－]/g,'-'));return Number.isFinite(n)?Math.round(n*100):null};
 const rows=[],expand=[],seen=new Set();let unparsed=0,pendingDetails=0;
 for(const head of heads){
  let box=null,id,date;const count=text(head).match(goods);
  for(let e=head.parentElement,i=0;e&&e!==root&&i<13;e=e.parentElement,i++){
   const content=text(e),explicit=[...e.querySelectorAll('[class*="order-info-content__"] span')].filter(vis).map(text).filter(v=>/^\d{8,30}$/.test(v));
   const ids=[...new Set([...content.matchAll(idPattern)].map(m=>m[1]).concat(explicit))];
   if(ids.length>1||[...e.querySelectorAll('[class*="details-wrapper-title__"]')].filter(vis).length>1)break;
   const d=content.match(datePattern);
   if(ids.length===1&&d){box=e;id=ids[0];date=d;break}
  }
  if(!box){unparsed++;continue}if(seen.has(id))continue;seen.add(id);
  const day=(date[1]||expected.day?.slice(0,4)||'')+'-'+date[2].padStart(2,'0')+'-'+date[3].padStart(2,'0');
  if(day!==expected.day){rows.push({id,day});continue}
  const products=[];
  for(const line of [...box.querySelectorAll('.pocketDetailLine')].filter(vis)){
   const nameNode=line.querySelector('.pocketDetailName'),countNode=line.querySelector('.pocketDetailCount'),priceNode=line.querySelector('.pocketDetailPrice');
   const q=vis(countNode)&&text(countNode).match(qty);
   if(!vis(nameNode)||!q)continue;
   const bundle=readParts(line,nameNode,text,vis,parseParts),name=bundle.name.replace(/\s+/g,' ').slice(0,160);
   if(!name||!/\p{L}/u.test(name)||/\d{8,}/.test(name))continue;
   products.push({name,quantity:Number(q[1]),lineTotal:vis(priceNode)&&number.test(text(priceNode))?money(text(priceNode)):null,...(bundle.components?{components:bundle.components}:{}),...(bundle.bundleIssue?{bundleIssue:bundle.bundleIssue}:{})});
  }
  const complete=products.length===Number(count[1])&&!products.some(p=>p.bundleIssue)&&(products.reduce((sum,p)=>sum+p.quantity,0)===Number(count[2])||productUnits(products)===Number(count[2]));
  const controls=[...head.querySelectorAll('button,span,div,a,[role="button"]')].filter(e=>vis(e)&&/^展开\s*[⌄∨▼]?$/.test(text(e))&&!e.closest('a[href]')&&!e.disabled);
  const deepest=controls.filter(e=>!controls.some(c=>c!==e&&e.contains(c)));
  if(!complete&&deepest.length===1)expand.push(deepest[0]);
  if(!complete&&!deepest.length&&/收起/.test(text(head)))pendingDetails++;
  const fees=[],issues=new Set(),feeNodes=new Set();
  const feeLabels=[...box.querySelectorAll('[class*="feeItemLabel__"],[class*="fee-detail-label__"]')].filter(vis);
  for(const label of feeLabels){
   const name=text(label).replace(/\s+/g,' ').slice(0,80);
   if(!name)continue;let found=false;
   for(let e=label.parentElement,i=0;e&&e!==box&&i<5;e=e.parentElement,i++){
    if(e.querySelectorAll('[class*="feeItemLabel__"],[class*="fee-detail-label__"]').length>1)break;
    const amounts=[...text(e).matchAll(currency)].map(x=>x[0]);
    if(amounts.length>1)break;if(!amounts.length)continue;
    const value=money(amounts[0]);if(!Number.isSafeInteger(value))break;
    if(!feeNodes.has(e)){fees.push({name,value});feeNodes.add(e)}found=true;break;
   }
   if(!found)issues.add(name+'金额未读全');
  }
  const packing=fees.filter(x=>x.name==='打包费'),outgoing=fees.filter(x=>x.name!=='打包费');
  if(packing.length>1)issues.add('打包费重复');
  for(const f of outgoing)if(f.value>0&&!/返还|返款|平台补贴|平台奖励|其他收入/.test(f.name))issues.add(f.name+'正负号待核对');
  const expenses=outgoing.reduce((sum,f)=>sum-f.value,0);
  if(expenses<0)issues.add('平台收支净额待核对');
  // The post-discount subtotal is intermediate, not another revenue or fee.
  const incomeNodes=[...box.querySelectorAll('[class*="expectedIncome__"]')].filter(vis);
  const incomeValues=[...new Set(incomeNodes.flatMap(e=>[...text(e).matchAll(currency)].map(x=>money(x[0]))))];
  const statusRegions=[...box.querySelectorAll('[class*="card-header__"],[class*="header-text__"]')];
  const states=statusRegions.flatMap(e=>leaves(e)).filter(x=>!x.e.closest('button,a,[role="button"]')).map(x=>x.s);
  const status=states.find(x=>/^(已取消|订单已取消|已退款|全额退款|部分退款|退款中)$/.test(x))||states.find(x=>/^(已完成|已送达|配送中|待接单)$/.test(x))||'';
  let serial=serialOf(box,text,vis);
  for(let parent=box.parentElement,n=0;!serial&&parent&&parent!==root&&n<3;n++,parent=parent.parentElement){
   if([...parent.querySelectorAll('[class*="details-wrapper-title__"]')].filter(vis).length!==1)break;serial=serialOf(parent,text,vis);
  }
  rows.push({id,day,time:date[4],serial,expectedKinds:Number(count[1]),expectedQuantity:Number(count[2]),expandable:!complete&&deepest.length===1,products,complete,status,actual:null,estimated:incomeValues.length===1?incomeValues[0]:null,
   packaging:packing.length<=1&&!issues.has('打包费金额未读全')?packing[0]?.value??0:null,
   expenses:issues.size?null:expenses,fees,feeIssues:[...issues]});
 }
 function pager(){
  const candidates=[...document.querySelectorAll('[class*="agination"],[class*="ager"],[aria-label*="分页"]')].filter(vis);
  for(const root of candidates){
   const all=[...root.querySelectorAll('button,li,a,[role="button"]')].filter(e=>vis(e)&&!e.closest('a[href]')&&!e.querySelector('a[href]'));
   const controls=all.filter(e=>!all.some(c=>c!==e&&e.contains(c)&&text(c)===text(e)));
   const key=e=>String(e.className)+' '+String(e.parentElement?.className)+' '+(e.getAttribute('title')||'')+' '+(e.getAttribute('aria-label')||'')+' '+text(e);
   const selected=e=>e?.getAttribute('aria-current')==='page'||/(?:^|[-_\s])(?:active|current|selected)(?:$|[-_\s])/i.test(String(e?.className));
   const disabled=e=>[e,e.parentElement].some(x=>x&&(x.disabled||x.getAttribute('aria-disabled')==='true'||/disabled/.test(String(x.className))||getComputedStyle(x).pointerEvents==='none'));
   const nums=controls.filter(e=>/^\d{1,4}$/.test(text(e))),current=[...new Set(nums.filter(e=>selected(e)||selected(e.parentElement)).map(e=>Number(text(e))))];
   if(current.length!==1)continue;const page=current[0];
   const nextNum=nums.filter(e=>Number(text(e))===page+1&&!disabled(e)),next=controls.filter(e=>/next|下一页/i.test(key(e))),prev=controls.filter(e=>/prev|上一页/i.test(key(e)));
   const first=nums.filter(e=>text(e)==='1'&&!disabled(e));
   const forward=nextNum.length===1?nextNum[0]:next.length===1&&!disabled(next[0])?next[0]:null;
   const last=next.length===1&&disabled(next[0])&&!forward;
   if(forward||last)return {page,next:forward,last,first:first.length===1?first[0]:null,prev:prev.length===1&&!disabled(prev[0])?prev[0]:null};
  }return null;
 }
 const p=pager(),empty=all.some(x=>/^(暂无订单|暂无相关订单|没有符合条件的订单)$/.test(x.s));
 const totals=[...new Set(all.flatMap(x=>[...x.s.matchAll(/^共\s*(\d+)\s*(?:单|条(?:订单|记录)?)$/g)].map(m=>Number(m[1]))))],totalOrders=totals.length===1?totals[0]:null;
 const sign=rows.map(r=>r.id).join(','),page=p?.page||1;
 if(action!=='read'){
  if(expected.sign!==sign||expected.page!==page||!rows.length)return false;
  if(action==='expand'&&expand.length){expand[0].click();return true}
  const control=action==='next'?p?.next:action==='first'?p?.first||p?.prev:null;
  if(control){control.click();return true}return false;
 }
 return {ok:!!rows.length||empty,reason:rows.length||empty?'':'订单编号或下单时间未读全，请等待加载完成后重试。',rows,sign,page,expand:expand.length,pendingDetails,unparsed,totalOrders,empty,canNext:!!p?.next,last:p?.last||(totalOrders!==null&&totalOrders===rows.length),pagerKnown:!!p,interaction};
}
const taobaoScript=(action,args={})=>'('+inTaobao.toString()+')('+JSON.stringify(action)+','+JSON.stringify(args)+','+cardSequence.toString()+','+parseComponents.toString()+','+readComponents.toString()+','+unitsOf.toString()+')';
module.exports={taobaoScript};
