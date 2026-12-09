// Extract a single rendered order-list page. No order actions or network requests.
const {cardSequence}=require('./capture-issues.cjs');
const {parseComponents,readComponents,unitsOf}=require('./bundle.cjs');
function inPage(action='read',expected=null,serialOf,parseParts,readParts,productUnits){
 const key=Symbol.for('jfc.order-watch.interaction');
 if(!window[key]){
  window[key]={count:0};for(const event of ['pointerdown','keydown','change'])window.addEventListener(event,e=>{if(e.isTrusted)window[key].count++},true);
 }
 const interaction=window[key].count;
 if(expected?.interaction!=null&&expected.interaction!==interaction)return {ok:false,reason:'网页内有手动操作，已暂停，核对门店和筛选后可重新启动。'};
 const tidy=s=>String(s||'').replace(/\u00a0/g,' ').trim();
 const tight=s=>tidy(s).replace(/\s/g,'');
 const visible=e=>e?.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[hidden],[aria-hidden="true"]');
 const visibleText=e=>tidy(e?.innerText);
 const quantity=/^(?:[xX×✕✖＊*]\s*(\d{1,4})|(\d{1,4})\s*件)$/;
 const order=/订单编号\s*[:：]?\s*(\d{8,30})(?!\d)/g;
 const time=/(?:\b(\d{4})[-/年])?(\d{1,2})[-/月](\d{1,2})(?:日)?\s+(\d{2}:\d{2})(?::\d{2})?\s*下单/;
 const goods=/(\d{1,3})\s*种商品\s*[,，]\s*共\s*(\d{1,4})\s*件/;
 const amountRE=/(商家实收金额|商家实收|(?<!顾客)实收金额|实际收入|预计收入)\s*[：:]?\s*[¥￥]?\s*([-−]?\s*\d[\d,]*(?:\.\d{1,2})?)/g;
 const feeLabels=['打包费','商家给顾客的订单优惠','佣金','商家给顾客的配送补贴','配送服务费'];
 const feeMoney=/[-−–－]?\s*[¥￥]\s*[-−–－]?\s*\d[\d,]*(?:\.\d{1,2})?/g;
 const price=/^[¥￥]?\s*[-−]?\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$|^[¥￥]?\s*[-−]?\s*\d+(?:\.\d{1,2})?$/;
 const detail=/(?:收货地址|取餐地址|顾客地址|顾客姓名|骑手|顾客电话|联系方式|手机号|备注|订单编号|打包费|配送费|退款|订单优惠|订单备注|佣金|预计收入|实收金额)/;
 const cleanName=s=>tidy(s).replace(/\s+/g,' ').replace(/^(?:(?:折|赠|拼好饭)\s+)+/,'').slice(0,160);
 const cents=s=>Math.round(Number(s.replace(/[,\s¥￥]/g,'').replace(/[−–－]/g,'-'))*100);
 function leaves(root){
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),out=[];
  for(let n,i=0;(n=w.nextNode())&&i++<25000;){const s=tidy(n.textContent),e=n.parentElement;if(s&&s.length<350&&!e.closest('input,textarea,select,script,style,[contenteditable=true]'))out.push({s,e})}
  return out;
 }
 function detectPager(){
  const controls='button,[role="button"],li,a';
  const candidates=[...document.querySelectorAll('[class*="agination"],[class*="ager"],[aria-label*="分页"]')].filter(e=>visible(e)&&e.querySelectorAll(controls).length<=40).slice(0,140);
  const noLink=e=>!e.closest('a[href]')&&!e.querySelector('a[href]');
  const disabled=e=>{
   for(let x=e,i=0;x&&i<3;x=x.parentElement,i++){
    if(x.disabled||x.getAttribute('aria-disabled')==='true'||/disabled/i.test(String(x.className))||getComputedStyle(x).pointerEvents==='none')return true;
   }
   return false;
  };
  const key=e=>String(e.className)+' '+(e.getAttribute('aria-label')||'')+' '+(e.getAttribute('title')||'');
  const numbered=e=>/^\d{1,4}$/.test(visibleText(e));
  const selected=e=>['page','true'].includes(e.getAttribute('aria-current'))||e.getAttribute('aria-selected')==='true'||/(?:^|[-_\s])(?:active|selected|current)(?:$|[-_\s])/i.test(String(e.className));
  const marked=e=>selected(e)||selected(e.parentElement)||[...e.querySelectorAll('[aria-current],[class]')].some(selected);
  const options=[];
  for(const r of candidates){
   const cs=[...r.querySelectorAll(controls)].filter(e=>visible(e)&&noLink(e));
   const small=cs.filter(e=>!cs.some(c=>c!==e&&e.contains(c)&&visibleText(c)===visibleText(e)));
   const nums=small.filter(numbered),active=[...new Set(nums.filter(marked).map(e=>Number(visibleText(e))))];if(active.length!==1)continue;
   const page=active[0], nextNumber=nums.filter(e=>Number(visibleText(e))===page+1&&!disabled(e));
   const next=small.filter(e=>!numbered(e)&&/(?:next|下一页)/i.test(key(e)));
   const prev=small.filter(e=>!numbered(e)&&/(?:prev|上一页)/i.test(key(e)));
   const first=nums.filter(e=>visibleText(e)==='1'&&!disabled(e));
   const nextControl=nextNumber.length===1?nextNumber[0]:next.length===1&&!disabled(next[0])?next[0]:null;
   const last=next.length===1&&disabled(next[0])&&!nextNumber.length;
   if(!nextControl&&!last)continue;
   options.push({page,next:nextControl,last,first:first.length===1?first[0]:null,prev:prev.length===1&&!disabled(prev[0])?prev[0]:null});
  }
  return options[0]||null;
 }
 const root=document.body;if(!root)return null;
 const shop=tight(expected?.store).replace(/[（）]/g,x=>x==='（'?'(' : ')'),all=leaves(root);
 // Match a full store label in the merchant shell, not an order or search result.
 const normalized=s=>tight(s).replace(/[（）]/g,x=>x==='（'?'(' : ')');
 const matchStore=!shop||all.some(({s,e})=>[s,visibleText(e),visibleText(e.parentElement)].some(x=>x.length<145&&normalized(x)===shop)&&visible(e)&&!e.closest('form')&&e.getBoundingClientRect().top<180);
 const menu=all.some(({s,e})=>tight(s)==='全部订单'&&visible(e));
 if(action==='store')return {ok:matchStore,interaction,reason:matchStore?'':'门店未匹配：请按网页顶部完整店名填写。'};
 if(action==='shell')return {ok:matchStore&&menu,interaction};
 if(action==='kind')return {orders:all.some(({s,e})=>visible(e)&&/订单编号\s*[:：]/.test(s))||menu&&all.some(({s,e})=>visible(e)&&/^共\s*\d+\s*单$/.test(s))};
 if(!expected?.shellVerified&&(!matchStore||!menu))return {ok:false,reason:!matchStore?'门店未匹配：请按网页顶部完整店名填写。':'请打开美团「订单管理 → 全部订单」。'};
 if(expected?.verifyDay){
  const dates=el=>{
   const rendered=visibleText(el);
   if(rendered.length>420||/订单编号/.test(rendered))return [];
   const inputs=[...el.querySelectorAll('input')].filter(visible).map(e=>e.value).filter(v=>/^\d{4}[-/]\d\d[-/]\d\d$/.test(v));
   return [...(rendered.match(/\b\d{4}[-/]\d\d[-/]\d\d\b/g)||[]),...inputs].map(d=>d.replace(/\//g,'-'));
  };
  for(const {s,e} of all){
   if(tight(s)!=='下单时间'||!visible(e))continue;
   let found=[];
   for(let a=e.parentElement,i=0;a&&i<4;i++,a=a.parentElement){
    const values=dates(a);
    if(values.length){found=values;break}
   }
   if(found.some(d=>d!==expected.day))return {ok:false,reason:'美团「下单时间」和所选数据日期不一致，请筛选 '+expected.day+' 单日后重试。'};
  }
 }
 const ids=new Map(),anchorIds=new Set();
 for(const {s,e} of all){
  if(!s.includes('订单编号')||!visible(e))continue;
  for(let box=e,i=0;box&&box!==root&&i<15;box=box.parentElement,i++){
   const txt=visibleText(box);if(txt.length>8500)break;
   const found=[...txt.matchAll(order)];if(found.length>1)break;
   if(found.length===1)anchorIds.add(found[0][1]);
   const date=txt.match(time),count=txt.match(goods);
   if(found.length===1&&date&&count){
    const amounts=[...txt.matchAll(amountRE)];
    if(amounts.length||i>=10||!box.parentElement||[...visibleText(box.parentElement).matchAll(order)].length>1){
     ids.set(found[0][1],{box,date,count,amounts});break;
    }
   }
  }
 }
 const rows=[],expand=[];
 for(const [id,{box,date,count,amounts}] of ids){
  const m=String(date[2]).padStart(2,'0'),d=String(date[3]).padStart(2,'0'),day=(date[1]||expected?.day?.slice(0,4)||'')+'-'+m+'-'+d;
  if(expected?.day&&day!==expected.day){rows.push({id,day});continue}
  const products=[];
  const texts=leaves(box).filter(x=>visible(x.e));
  const structured=[...box.querySelectorAll('[class*="cart-item_"],[class~="cart-item"]')].filter(visible);
  for(const line of structured){
   const nameNode=line.querySelector('[class*="food-name_"],[class~="food-name"]'),countNode=line.querySelector('[class*="food-count_"],[class~="food-count"]');
   if(!visible(nameNode)||!visible(countNode))continue;
   const childFields=[...countNode.children].filter(visible).map(visibleText);
   const fields=childFields.some(x=>quantity.test(x))?childFields:visibleText(countNode).split(/\n/).map(tidy).filter(Boolean),q=fields.findIndex(x=>quantity.test(x));
   const raw=visibleText(countNode),joined=q<0?raw.match(/[xX×✕✖＊*]\s*(\d{1,4})(?!\d)/):null;
   if(q<0&&!joined)continue;
   const qty=q>=0?fields[q].match(quantity):joined,tail=joined?raw.slice(joined.index+joined[0].length).trim():'';
   const amounts=q>=0?fields.slice(q+1).filter(x=>price.test(x)):price.test(tail)?[tail]:tail.match(/[¥￥]\s*\d[\d,]*(?:\.\d{1,2})?/g)||[];
   const bundle=readParts(line,nameNode,visibleText,visible,parseParts),name=cleanName(bundle.name);
   if(!name||!/[\p{L}]/u.test(name)||/\d{8,}/.test(name))continue;
   products.push({name,quantity:Number(qty[1]||qty[2]),lineTotal:amounts.length===1?cents(amounts[0]):null,...(bundle.components?{components:bundle.components}:{}),...(bundle.bundleIssue?{bundleIssue:bundle.bundleIssue}:{})});
  }
  if(!structured.length)
  for(const {s,e} of texts){
   const q=s.match(quantity);if(!q)continue;
   for(let a=e.parentElement,i=0;a&&a!==box&&i<7;a=a.parentElement,i++){
    const lines=visibleText(a).split(/\n/).map(tidy).filter(Boolean);
    if(lines.length>10||lines.some(x=>detail.test(x)||goods.test(x)))break;
    const p=lines.findIndex(x=>x.match(quantity)?.[0]===q[0]);if(p<1)continue;
    const meaningful=lines.slice(0,p).filter(x=>!price.test(x)&&!/^折$|^赠$|^优惠$/.test(x)&&!/^[¥￥]/.test(x));
    if(meaningful.length!==1)continue;
    const name=cleanName(meaningful[0]);if(!name||!/[\p{L}]/u.test(name)||/\d{8,}/.test(name))break;
    const right=lines.slice(p+1).filter(x=>price.test(x));
    products.push({name,quantity:Number(q[1]||q[2]),lineTotal:right.length===1?cents(right[0]):null});break;
   }
  }
  const complete=products.length===Number(count[1])&&!products.some(p=>p.bundleIssue)&&(products.reduce((a,b)=>a+b.quantity,0)===Number(count[2])||productUnits(products)===Number(count[2]));
  if(!complete){
   const buttons=[...box.querySelectorAll('button,[role="button"],span')].filter(b=>visible(b)&&/^展开(?:全部商品|商品)?\s*[⌄∨▼]?$/.test(visibleText(b))&&!b.closest('a[href]')&&!b.disabled&&goods.test(visibleText(b.parentElement?.parentElement)));
   const deepest=buttons.filter(b=>!buttons.some(c=>b!==c&&b.contains(c)));
   if(deepest.length===1)expand.push(deepest[0]);
  }
  const sum=(names)=>{
   const values=[...new Set(amounts.filter(a=>names.test(a[1])).map(a=>cents(a[2])))];
   return values.length===1&&Number.isSafeInteger(values[0])?values[0]:null;
  };
  // Read one displayed fee row at a time, including labels with delivery notes.
  const feeRows=new Map(),dispute=new Set();
  const end=texts.findIndex(x=>/^(预计收入|商家实收金额|商家实收|实收金额|实际收入)/.test(x.s));
  let start=texts.findIndex(x=>feeLabels.some(n=>x.s.startsWith(n)));
  if(structured.length){
   const last=structured[structured.length-1];
   start=texts.findLastIndex(x=>last.contains(x.e))+1;
  }
  const finance=start>=0?texts.slice(start,end>=start?end:undefined):[];
  const knownFees=finance.filter(x=>feeLabels.some(n=>x.s.startsWith(n)));
  const otherFees=finance.filter(x=>!feeLabels.some(n=>x.s.startsWith(n))&&/[-−–－]\s*(?:[¥￥]|\d|$)/.test(x.s));
  for(const {s,e} of [...knownFees,...otherFees]){
   if([...feeRows.keys()].some(row=>row.contains(e)))continue;
   const known=feeLabels.find(n=>s.startsWith(n));
   let found=false;
   for(let row=e,i=0;row&&row!==box&&i<7;row=row.parentElement,i++){
    const content=visibleText(row);
    if(content.length>650||goods.test(content)||/订单编号|预计收入|实收金额/.test(content)||row.querySelector('[class*="cart-item_"],[class~="cart-item"]'))break;
    const fields=leaves(row).filter(x=>visible(x.e));
    const label=known||fields.find(x=>/[\p{L}]/u.test(x.s)&&!/[¥￥]/.test(x.s))?.s||tidy(content.replace(feeMoney,''));
    if(!label)continue;
    const matches=[...content.matchAll(feeMoney)].map(m=>m[0]);
    const amounts=matches.length?matches:fields.filter(x=>price.test(x.s)).map(x=>x.s);
    if(amounts.length>1)break;
    if(!amounts.length)continue;
    const name=feeLabels.find(n=>label.startsWith(n))||label.slice(0,80),value=cents(amounts[0]);
    if(!Number.isSafeInteger(value))break;
    if(known&&name!==known)break;
    if(name!=='打包费'&&value>0){dispute.add(name);break}
    if(name!=='打包费'&&!known&&value===0)continue;
    feeRows.set(row,{name,value});found=true;break;
   }
   if(known&&!found)dispute.add(known);
  }
  const fees=[...feeRows.values()],packing=fees.filter(x=>x.name==='打包费'),expense=fees.filter(x=>x.name!=='打包费');
  if(packing.length>1)dispute.add('打包费');
  const knownStatuses=texts.map(x=>x.s).filter(x=>/^(已完成|已送达|已取消|订单已取消|已退款|全额退款|部分退款|退款中|配送中|待接单)$/.test(x));
  const status=knownStatuses.find(x=>/退款|取消/.test(x))||knownStatuses[0]||'';
  const category=texts.some(x=>/^拼好饭(?:一起送)?$/.test(x.s))?'拼好饭':'';
  let serial=serialOf(box,visibleText,visible);
  for(let parent=box.parentElement,n=0;!serial&&parent&&parent!==root&&n<3;n++,parent=parent.parentElement){
   if([...visibleText(parent).matchAll(order)].length!==1)break;serial=serialOf(parent,visibleText,visible);
  }
  rows.push({id,day,time:date[4],serial,expectedKinds:Number(count[1]),expectedQuantity:Number(count[2]),expandable:!complete&&expand.some(b=>box.contains(b)),products,complete,status,category,packaging:dispute.has('打包费')?null:packing[0]?.value??0,
   expenses:[...dispute].some(n=>n!=='打包费')?null:expense.reduce((sum,f)=>sum-f.value,0),
   feeIssues:[...dispute],fees,
   actual:sum(/^(商家实收金额|商家实收|实收金额|实际收入)$/),estimated:sum(/^预计收入$/)});
 }
 const pager=detectPager();
 const unread=[...anchorIds].filter(x=>!ids.has(x)).map(id=>({id,day:expected.day,complete:false,products:[]})),unparsed=unread.length;
 const empty=all.some(({s,e})=>/^(暂无订单|暂无相关订单|没有符合条件的订单|无符合条件的订单)$/.test(tight(s))&&visible(e));
 const single=all.some(({s,e})=>{const n=tight(s).match(/^共(\d+)条(?:订单|记录)?$/);return n&&Number(n[1])===rows.length&&visible(e)});
 const totalLabels=[...new Set([...visibleText(root).split('订单编号')[0].matchAll(/共\s*(\d{1,6})\s*单(?!\d)/g)].map(m=>m[1]))];
 const sign=rows.map(x=>x.id).join(',');
 if(action!=='read'){
  if(!expected||sign!==expected.sign||(pager?.page||1)!==expected.page||!rows.length)return false;
  if(action==='expand'){for(const b of expand.slice(0,40))b.click();return !!expand.length}
  if(action==='next'&&pager?.next){pager.next.click();return true}
  if(action==='first'&&pager?.first){pager.first.click();return true}
  if(action==='first'&&pager?.prev){pager.prev.click();return true}
  return false;
 }
 return {ok:!!rows.length||!!unread.length||empty,reason:rows.length||empty?'':'页面没有读到完整订单卡片，请等待加载或展开一条商品后重试。',rows,sign:sign||unread.map(r=>r.id).join(','),empty,page:pager?.page||1,canNext:!!pager?.next,last:pager?.last||single,pagerKnown:!!pager,expand:expand.length,unparsed,unread,totalOrders:totalLabels.length===1?Number(totalLabels[0]):null,interaction};
}
function domScript(action,args){return '('+inPage.toString()+')('+JSON.stringify(action)+','+JSON.stringify(args)+','+cardSequence.toString()+','+parseComponents.toString()+','+readComponents.toString()+','+unitsOf.toString()+')'}
module.exports={domScript};
