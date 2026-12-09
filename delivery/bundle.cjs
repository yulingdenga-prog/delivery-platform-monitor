// Parse only explicit component quantities. Commas inside specifications are not separators.
function parseComponents(raw){
 if(typeof raw!=='string'||raw.length>4000)return null;
 const parts=[];let start=0,depth=0;
 for(let i=0;i<raw.length;i++){
  const c=raw[i];if('（(['.includes(c))depth++;else if('）)]'.includes(c)){depth--;if(depth<0)return null}
  if(!depth&&/[,，、;；\n]/.test(c)){const s=raw.slice(start,i).trim();if(s)parts.push(s);start=i+1}
 }
 if(depth)return null;const last=raw.slice(start).trim();if(last)parts.push(last);
 if(parts.length<2||parts.length>50)return null;
 const result=[];
 for(const text of parts){
  const m=text.match(/^(.+?)\s*[xX×✕✖]\s*(\d{1,4})\s*$/u);
  if(!m)return null;
  const name=m[1].trim().replace(/\s+/g,' '),quantity=Number(m[2]);
  if(!name||name.length>160||!quantity||!/\p{L}/u.test(name)||/[\u0000-\u001f]|\d{8,}|订单编号|顾客|地址|备注|打包费|配送费/.test(name))return null;
  result.push({name,quantity});
 }
 return result;
}
// This function executes inside merchant frames and only inspects the current product row.
function readComponents(container,nameNode,text,visible,parse){
 const primary=text(nameNode),first=primary.split('\n')[0].trim(),candidates=new Map();
 const nodes=[nameNode,...container.querySelectorAll('*')].filter(e=>visible(e)&&!e.closest('[class*="food-count"],.pocketDetailCount,.pocketDetailPrice,.item-detail,button,a,input,textarea'));
 const add=raw=>{
  const parts=parse(raw);if(!parts)return;
  if(parts[0].name===first||first&&parts[0].name.startsWith(first+' '))return;
  const key=JSON.stringify(parts);if(!candidates.has(key))candidates.set(key,{raw,components:parts});
 };
 for(const node of nodes){const raw=text(node);if(raw.length<=4000){add(raw);if(raw.startsWith(first+'\n'))add(raw.slice(first.length).trim())}}
 if(candidates.size!==1){
  const hint=nodes.some(e=>(text(e).match(/[xX×✕✖]\s*\d{1,4}/g)||[]).length>=2);
  return {name:hint||candidates.size?primary.split('\n')[0]:primary,components:null,bundleIssue:candidates.size?'套餐组成明细存在冲突，请核对后补录':hint?'套餐组成未能完整识别，请核对各项名称和数量后补录':''};
 }
 const hit=[...candidates.values()][0],name=primary.includes(hit.raw)?primary.replace(hit.raw,'').trim():primary;
 return {name:name||first,components:hit.components,bundleIssue:''};
}
function unitsOf(products){return products.reduce((n,p)=>n+(p.components?.length?p.components.reduce((s,c)=>s+c.quantity,0)*p.quantity:p.quantity),0)}
module.exports={parseComponents,readComponents,unitsOf};
