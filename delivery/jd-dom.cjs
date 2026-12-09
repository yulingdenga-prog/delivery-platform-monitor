const {jdProductName}=require('./catalog.cjs');
const {cardSequence}=require('./capture-issues.cjs');
const {parseComponents,readComponents,unitsOf}=require('./bundle.cjs');
// Read only the fields needed for the order table. Click only product expansion and paging.
function inJd(action, expected, productName,serialOf,parseParts,readParts,productUnits) {
 const {store, day}=expected;
 const text=e=>(e?.innerText||'').trim();
 const normalize=s=>String(s||'').normalize('NFKC').replace(/[\s·•]/g,'');
 const visible=e=>!!e?.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[hidden],[aria-hidden="true"]');
 const all=(root,selector)=>[...root.querySelectorAll(selector)].filter(visible);
 const orderPage=location.origin==='https://store.jddj.com'&&/^\/plus\/order\/all\/?$/.test(location.pathname);
 if(action==='kind')return {orders:orderPage};
 if(!orderPage)return {ok:false,reason:'请打开京东外卖「订单管理 → 全部订单」。'};

 const key=Symbol.for('jfc.jd-orders.interaction');
 if(!window[key]){
  window[key]={count:0};
  for(const name of ['pointerdown','keydown','change'])window.addEventListener(name,e=>{if(e.isTrusted)window[key].count++},true);
 }
 const interaction=window[key].count;
 if(expected.interaction!=null&&interaction!==expected.interaction)return {ok:false,reason:'京东网页内有手动操作，请核对门店和筛选后重新开始。'};
 const currentStores=all(document,'.jd-pro-top-menu__right button.selector-trigger').map(text);
 if(currentStores.length!==1||normalize(currentStores[0])!==normalize(store)){
  return {ok:false,reason:'京东门店未匹配。请先在网页顶部选择对应分店，再填写网页显示的完整店名。'};
 }
 if(action==='shell')return {ok:true,interaction};

 const filters=all(document,'.filter-box .item');
 const statusFilter=filters.find(e=>normalize(text(e.firstElementChild))==='订单状态');
 const status=statusFilter?all(statusFilter,'.is-active,.is-checked,[aria-selected="true"]').map(text):[];
 if(status.length&&!status.some(x=>x==='全部'||x==='全部订单'))return {ok:false,reason:'请将京东订单状态设为「全部」。'};
 const dates=all(document,'.filter-box input').map(e=>e.value).filter(v=>/^\d{4}-\d\d-\d\d$/.test(v));
 if(dates.length!==2||dates.some(d=>d!==day))return {ok:false,reason:'请将京东「下单时间」筛选为 '+day+' 单日。'};

 const cents=s=>{
  if(!/^[-−–－]?\s*[¥￥]\s*\d[\d,]*(?:\.\d{1,2})?$/.test(s))return null;
  const value=Math.round(Number(s.replace(/[¥￥,\s]/g,'').replace(/[−–－]/g,'-'))*100);
  return Number.isSafeInteger(value)?value:null;
 };
 const rows=[],expand=[];
 let pendingDetails=0,unparsed=0;
 for(const card of all(document,'.base-cardList-content > .base-card')){
  const description=text(card.querySelector(':scope > .order-desc'));
  const identity=description.match(/(?:^|\|)\s*所属门店\s*[:：]\s*([^|]+?)\s*\|/);
  const orderId=description.match(/(?:^|\|)\s*订单编号\s*[:：]\s*(\d{8,30})(?!\d)/);
  const orderedAt=description.match(/(?:^|\|)\s*(?:(\d{4})[-/])?(\d{1,2})[-/](\d{1,2})\s+(\d\d:\d\d)(?::\d\d)?\s*下单/);
  const header=card.querySelector('.order-details .product-info-header');
  const counts=text(header?.querySelector('.header-left > .name')).match(/^(\d+)\s*种商品\s*[,，]\s*共\s*(\d+)\s*件/);
  if(!identity||!orderId||!orderedAt||!counts){unparsed++;continue}
  const orderShop=normalize(identity[1]);
  const shopWithoutCity=normalize(identity[1].replace(/^\S+市\s+/, ''));
  if(orderShop!==normalize(store)&&shopWithoutCity!==normalize(store))return {ok:false,reason:'京东订单列表包含其他分店。请选择单个分店并等待列表刷新。'};
  const orderDay=(orderedAt[1]||day.slice(0,4))+'-'+orderedAt[2].padStart(2,'0')+'-'+orderedAt[3].padStart(2,'0');
  if(orderDay!==day)return {ok:false,reason:'京东订单列表包含其他日期，请检查下单时间。'};

  const products=[];
  for(const product of all(card,'.order-details .section .product')){
   const detail=product.querySelector(':scope > .item-detail');
   const quantity=text(detail?.querySelector(':scope > .name')).match(/^[xX×]\s*(\d{1,4})$/);
   const prices=detail?all(detail,':scope > .price'):[];
   const bundle=readParts(product,product.querySelector(':scope > .discount'),text,visible,parseParts);
   const name=productName(bundle.name.replace(/\s+/g,' ').replace(/^(?:折|赠)\s+/,'')).slice(0,160);
   if(name&&quantity&&/\p{L}/u.test(name)&&!/\d{8,}/.test(name)){
    products.push({name,quantity:Number(quantity[1]),lineTotal:prices.length?cents(text(prices.at(-1))):null,...(bundle.components?{components:bundle.components}:{}),...(bundle.bundleIssue?{bundleIssue:bundle.bundleIssue}:{})});
   }
  }
  const complete=products.length===Number(counts[1])&&!products.some(p=>p.bundleIssue)&&(products.reduce((sum,p)=>sum+p.quantity,0)===Number(counts[2])||productUnits(products)===Number(counts[2]));
  const buttons=header?all(header,'button'):[],toggle=buttons.find(b=>/^展开(?:商品)?$/.test(text(b))&&!b.disabled);
  if(!complete&&toggle)expand.push(toggle);
  if(!complete&&!toggle&&buttons.some(b=>text(b)==='收起'))pendingDetails++;

  const fees=[],feeIssues=[];
  for(const fee of all(card,'.order-details .section > .fee')){
   const name=text(fee.firstElementChild).slice(0,80);
   if(name==='商品优惠后金额')continue;
   const amounts=all(fee,'.price');
   const amount=amounts.length===1?cents(text(amounts[0])):null;
   if(!name||amount===null||name!=='打包费'&&amount>0&&!/返还|返款|平台补贴|平台奖励|其他收入/.test(name)){
    feeIssues.push((name||'平台费用')+'金额待核对');
   }else fees.push({name,value:amount});
  }
  const packing=fees.filter(f=>f.name==='打包费');
  if(packing.length>1||packing.some(f=>f.value<0))feeIssues.push('打包费待核对');
  const expenses=fees.filter(f=>f.name!=='打包费').reduce((sum,f)=>sum-f.value,0);
  if(expenses<0)feeIssues.push('平台收支净额待核对');
  const income=all(card,'.order-details .section > .income .price');
  const incomeMatch=text(header?.querySelector('.header-left')).match(/预计收入\s*([-−]?\s*[¥￥]\s*\d[\d,]*(?:\.\d{1,2})?)/);
  const estimated=income.length===1?cents(text(income[0])):incomeMatch?cents(incomeMatch[1]):null;
  const statusText=text(card.querySelector(':scope > .base-info'));
  const orderStatus=statusText.match(/已取消|已退款|全额退款|部分退款|退款中|已完成|已送达|配送中|待接单/)?.[0]||'';
  rows.push({id:orderId[1],day:orderDay,time:orderedAt[4],serial:serialOf(card,text,visible),expectedKinds:Number(counts[1]),expectedQuantity:Number(counts[2]),expandable:!!toggle,products,complete,status:orderStatus,actual:null,estimated,
   packaging:packing.length===1?packing[0].value:packing.length?null:0,expenses:feeIssues.length?null:expenses,fees,feeIssues});
 }
 const pageControls=all(document,'li.dj-pagination-num');
 const selected=pageControls.filter(e=>e.classList.contains('is-active'));
 const page=selected.length===1?Number(text(selected[0])):1;
 const nextNumber=pageControls.find(e=>text(e)===String(page+1));
 const first=pageControls.find(e=>text(e)==='1');
 const arrows=all(document,'li.dj-pagination-left');
 const arrow=direction=>arrows.find(e=>e.querySelector('.arrow-'+direction)&&!e.classList.contains('is-disabled')&&e.getAttribute('aria-disabled')!=='true');
 const total=text(document.querySelector('.base-cardList .filter-head-left-num')).match(/^共\s*(\d+)\s*单$/);
 const totalOrders=total?Number(total[1]):null;
 const lastNumber=Math.max(0,...pageControls.map(e=>Number(text(e))||0));
 const next=nextNumber||(page<lastNumber?arrow('right'):null);
 const sign=rows.map(r=>r.id).join(',');
 const empty=totalOrders===0||all(document,'.page-content .el-empty,.page-content .jd-empty,.page-content .dj-empty').some(e=>/暂无|没有/.test(text(e)));
 const last=totalOrders!==null&&totalOrders===rows.length&&page===1;
 if(action!=='read'){
  if(!rows.length||expected.page!==page||expected.sign!==sign)return false;
  const control=action==='expand'?expand[0]:action==='next'?next:action==='first'?first||arrow('left'):null;
  if(!control)return false;
  control.click();
  return true;
 }
 return {ok:!!rows.length||empty,reason:rows.length||empty?'':'京东订单列表尚未就绪，或订单编号、下单时间没有读全。',
  rows,sign,page,totalOrders,empty,last,canNext:!!next,pagerKnown:selected.length===1,expand:expand.length,pendingDetails,unparsed,interaction};
}
const jdScript=(action,args={})=>'('+inJd.toString()+')('+JSON.stringify(action)+','+JSON.stringify(args)+','+jdProductName.toString()+','+cardSequence.toString()+','+parseComponents.toString()+','+readComponents.toString()+','+unitsOf.toString()+')';
module.exports={jdScript};
