const validId=id=>typeof id==='string'&&/^\d{8,30}$/.test(id);
const {unitsOf}=require('./bundle.cjs');
const sequence=n=>Number.isInteger(n)&&n>0&&n<=999999?n:null;
const label=(platform,n)=>({meituan:'美团',taobao:'淘宝',jd:'京东'}[platform]||'平台')+(sequence(n)?'第'+n+'单':'订单（流水号未采到）');
// Runs in the merchant frame. Only a standalone daily-number badge is eligible.
function cardSequence(card,read,visible){
 const values=new Set();
 for(const e of card.querySelectorAll('*')){
  if(!visible(e)||e.closest('[class*="remark"],[class*="address"],[class*="customer"],[class*="memo"]'))continue;
  const m=read(e).match(/^(?:#\s*|第\s*)(\d{1,6})(?:\s*单)?$/);
  if(m&&Number(m[1])>0)values.add(Number(m[1]));
 }
 return values.size===1?[...values][0]:null;
}
function captureIssue(row,day,page,index=0){
 const cleanName=s=>typeof s==='string'&&s.length<=160&&!/[\u0000-\u001f]/.test(s)&&!/\d{8,}/.test(s);
 const products=(Array.isArray(row.products)?row.products:[]).slice(0,100).filter(p=>cleanName(p?.name)).map(p=>({name:p.name,quantity:Number.isInteger(p.quantity)?p.quantity:null,lineTotal:Number.isSafeInteger(p.lineTotal)?p.lineTotal:null,...(Array.isArray(p.components)?{components:p.components.slice(0,50).filter(c=>cleanName(c?.name)&&Number.isInteger(c.quantity)&&c.quantity>0&&c.quantity<=9999).map(c=>({name:c.name,quantity:c.quantity}))}:{})}));
 const expectedKinds=Number.isInteger(row.expectedKinds)?row.expectedKinds:null,expectedQuantity=Number.isInteger(row.expectedQuantity)?row.expectedQuantity:null;
 const quantity=products.reduce((n,p)=>n+(p.quantity||0),0),reasons=[];
 if(!validId(row.id))reasons.push('订单编号未读到，需要在平台订单详情核对');
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time||''))reasons.push('下单时间未读到');
 if(expectedKinds!==null&&products.length!==expectedKinds)reasons.push('网页标注 '+expectedKinds+' 种商品，只读到 '+products.length+' 行');
 if(expectedQuantity!==null&&quantity!==expectedQuantity&&unitsOf(products)!==expectedQuantity)reasons.push('网页标注共 '+expectedQuantity+' 件，只读到 '+quantity+' 件（含已读套餐组成 '+unitsOf(products)+' 件）');
 for(const p of row.products||[])if(p.bundleIssue)reasons.push(p.bundleIssue);
 if(products.some(p=>!p.name.trim()||!Number.isInteger(p.quantity)||p.quantity<1))reasons.push('商品名称或数量无效');
 if(!row.complete&&!reasons.length)reasons.push(products.length?'商品明细未通过完整性核对':'未读到商品明细');
 if(row.detailTimeout)reasons.push('展开后等待超时，商品详情没有完整返回');
 if(!row.complete&&!row.detailTimeout)reasons.push(row.expandable?'商品区域尚未展开完整':'没有可用的展开按钮，可能是详情未返回或商品页面结构发生变化');
 const money=n=>Number.isSafeInteger(n)&&Math.abs(n)<=100000000?n:null;
 return {key:validId(row.id)?row.id:'page-'+page+'-'+index,id:validId(row.id)?row.id:'',day,time:row.time||'',serial:sequence(row.serial),page,expectedKinds,expectedQuantity,products,
  estimated:money(row.estimated),actual:money(row.actual),packaging:money(row.packaging),expenses:money(row.expenses),status:row.status||'',category:row.category||'',reason:reasons.join('。'),updatedAt:new Date().toISOString()};
}
module.exports={validId,sequence,label,cardSequence,captureIssue};
