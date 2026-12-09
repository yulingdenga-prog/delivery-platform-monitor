function productKey(name){
 const clean=exactProductKey(name)
  .replace(/\(折后[¥￥]\d+(?:\.\d+)?\)$/,'')
  .replace(/\(默认\)$/,'')
  .replace(/\((?:不切|切块)\)$/,'');
 const pair=clean.match(/^([^拼()+]+)拼([^拼()+]+)饭$/);
 return pair?'双拼:'+pair.slice(1).sort().join('+'):clean;
}
// Compare the complete product label; only presentation spaces and full-width characters are normalized.
const exactProductKey=name=>String(name||'').normalize('NFKC').replace(/\s+/g,'');
function jdProductName(name){
 return name.replace(/(?:\s+默认|\s*[（(]\s*默认\s*[）)])\s*$/u,'').trimEnd()||name;
}
function jdCostName(name){
 const product=jdProductName(name);
 return product.replace(/(?:\s+(?:切块|不切|切)|\s*[（(]\s*(?:切块|不切|切)\s*[）)])\s*$/u,'').trimEnd()||product;
}
function catalogRows(table,{exact=false}={}){
 if(!Array.isArray(table)||table[0]?.map(s=>String(s||'').trim()).slice(0,3).join('|')!=='分类|产品名|总成本')throw Error('表头需为「分类、产品名、总成本」。');
 let category='';const unique=new Map();
 for(let i=1;i<table.length;i++){
  const [c,n,v]=table[i]||[],name=String(n??'').trim();
  if(c!=null&&String(c).trim())category=String(c).trim();
  if(!name&&(v==null||v===''))continue;
  if(!category||!name||name.length>160||typeof v!=='number'||!Number.isFinite(v)||v<0||v>1000000)throw Error('第 '+(i+1)+' 行成本或商品名称无效。');
  const units=Math.round(v*1000000),key=(exact?exactProductKey:productKey)(name),id=JSON.stringify([key,category]);
  if(unique.has(id)&&unique.get(id).units!==units)throw Error('同分类内同一商品有不同成本：'+name);
  if(!unique.has(id))unique.set(id,{key,name,category,units});
 }
 if(!unique.size)throw Error('成本表没有数据。');
 return [...unique.values()];
}
function readCatalog(file){
 const fs=require('node:fs'),XLSX=require('xlsx'),data=fs.readFileSync(file);
 if(data.length>8*1024*1024)throw Error('成本表文件过大。');
 const book=XLSX.read(data,{type:'buffer',sheetRows:20001});
 const sheets=book.SheetNames.map(s=>XLSX.utils.sheet_to_json(book.Sheets[s],{header:1,defval:null,raw:true})).filter(t=>t[0]?.map(s=>String(s||'').trim()).slice(0,3).join('|')==='分类|产品名|总成本');
 if(sheets.length!==1||sheets[0].length>20000)throw Error('请提供一张有效的成本清单。');
 return catalogRows(sheets[0]);
}
module.exports={productKey,exactProductKey,jdProductName,jdCostName,catalogRows,readCatalog};
