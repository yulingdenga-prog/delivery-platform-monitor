const JSZip=require('jszip/dist/jszip.min.js');
const {platforms}=require('./platforms.cjs');
const escape=x=>String(x).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[<>&"']/g,m=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[m]));
function daily(records,day){
 const newest=new Map();
 for(const r of records){if(r.day!==day)continue;for(const m of r.rows){
  const k=JSON.stringify([r.platform,r.store,m.label,m.unit]);const before=newest.get(k);
  if(!before||r.at>=before.at)newest.set(k,{...m,...{platform:r.platform,store:r.store,at:r.at,origin:r.origin}});
 }}
 return [...newest.values()].sort((a,b)=>a.platform.localeCompare(b.platform)||a.store.localeCompare(b.store,'zh-CN')||a.label.localeCompare(b.label,'zh-CN'));
}
const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relationships='http://schemas.openxmlformats.org/package/2006/relationships';
const office='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const types='http://schemas.openxmlformats.org/package/2006/content-types';
const stamp=at=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(at));
function buildReport(records,day,format){
 const data=daily(records,day);if(!data.length)throw Error('所选日期没有已确认的采集数据。');
 const used=new Set(data.map(r=>r.platform)),missing=platforms.filter(p=>!used.has(p.id)).map(p=>p.name);
 const note='数据来自 '+used.size+' / 3 个平台。'+(missing.length?'未采集：'+missing.join('、')+'。':'')+'同平台、门店、指标和单位保留当日最后确认值；缺失不记为零，各平台不合计。';
 const headings=['平台','门店 / 范围','指标','页面数值','单位（如有）','采集时间（北京时间）','来源域名'];
 const rows=data.map(x=>[platforms.find(p=>p.id===x.platform)?.name||x.platform,x.store,x.label,x.raw,x.unit,stamp(x.at),x.origin]);
 const zip=new JSZip(),defaults='<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>';
 if(format==='docx'){
  const run=(s,bold=false)=>'<w:r><w:rPr><w:rFonts w:ascii="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:eastAsia="Microsoft YaHei"/>'+(bold?'<w:b/>':'')+'</w:rPr><w:t xml:space="preserve">'+escape(s)+'</w:t></w:r>';
  const p=(s,bold=false)=>'<w:p>'+run(s,bold)+'</w:p>';
  const widths=[1450,2050,1950,1300,1400,2400,3000];
  const table=[headings,...rows].map((r,i)=>'<w:tr><w:trPr><w:cantSplit/>'+(i===0?'<w:tblHeader/>':'')+'</w:trPr>'+r.map((x,j)=>'<w:tc><w:tcPr><w:tcW w:w="'+widths[j]+'" w:type="dxa"/></w:tcPr>'+p(x,i===0)+'</w:tc>').join('')+'</w:tr>').join('');
  zip.file('[Content_Types].xml',xml+'<Types xmlns="'+types+'">'+defaults+'<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels',xml+'<Relationships xmlns="'+relationships+'"><Relationship Id="rId1" Type="'+office+'/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml',xml+'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+p('外卖经营日报 · '+day,true)+p(note)+
   '<w:tbl><w:tblPr><w:tblW w:w="13550" w:type="dxa"/><w:tblBorders>'+['top','left','bottom','right','insideH','insideV'].map(x=>'<w:'+x+' w:val="single" w:sz="4" w:color="D4D4DA"/>').join('')+'</w:tblBorders></w:tblPr><w:tblGrid>'+widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join('')+'</w:tblGrid>'+table+'</w:tbl><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="900" w:right="900" w:bottom="900" w:left="900" w:header="450" w:footer="450" w:gutter="0"/></w:sectPr></w:body></w:document>');
 }else if(format==='xlsx'){
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  zip.file('[Content_Types].xml',xml+'<Types xmlns="'+types+'">'+defaults+'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  zip.file('_rels/.rels',xml+'<Relationships xmlns="'+relationships+'"><Relationship Id="rId1" Type="'+office+'/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/_rels/workbook.xml.rels',xml+'<Relationships xmlns="'+relationships+'"><Relationship Id="rId1" Type="'+office+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file('xl/workbook.xml',xml+'<workbook xmlns="'+ns+'" xmlns:r="'+office+'"><sheets><sheet name="外卖日报" sheetId="1" r:id="rId1"/></sheets></workbook>');
  const cells=[['外卖经营日报',day],[note],headings,...rows].map((r,i)=>'<row r="'+(i+1)+'">'+r.map((c,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+escape(c)+'</t></is></c>').join('')+'</row>').join('');
  zip.file('xl/worksheets/sheet1.xml',xml+'<worksheet xmlns="'+ns+'"><cols>'+[16,28,23,17,16,24,35].map((width,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+width+'" customWidth="1"/>').join('')+'</cols><sheetData>'+cells+'</sheetData></worksheet>');
 }else throw Error('不支持的导出格式');
 return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}
module.exports={daily,buildReport};
