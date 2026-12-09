const test=require('node:test'),assert=require('node:assert/strict');
const {merge}=require('../delivery/collect.cjs');
const {daily,buildReport}=require('../delivery/report.cjs');
const {platforms,safeUrl}=require('../delivery/platforms.cjs');
const JSZip=require('jszip');
test('only official HTTPS platform URLs, including the Meituan SPA entry',()=>{
 const p=platforms[0];
 assert.equal(safeUrl(p.home,p).hash,'#/new_fe/business#/index');
 for(const x of ['https://waimaie.meituan.com.evil.invalid','https://evil.invalid/?waimaie.meituan.com','http://waimaie.meituan.com/','https://a:b@meituan.com/','file:///C:/Windows','https://jd.com/'])assert.equal(safeUrl(x,p),null);
});
test('rejects unrelated rows, implausible identifiers, and conflicting card values across frames',()=>{
 const x=merge([{rows:[{label:'营业额（元）',raw:'1,218.30'},{label:'手机号',raw:'10000000000'},{label:'订单数',raw:'10000000000'},{label:'曝光次数',raw:'1,000'},{label:'退款金额',raw:'—'}]},{rows:[{label:'曝光次数',raw:'900'},{label:'营业额（元）',raw:'1218.30'}]}]);
 assert.equal(x.rows.length,1);assert.equal(x.rows[0].label,'营业额');assert.equal(x.rows[0].unit,'元');
 assert.deepEqual(x.ambiguous,['曝光次数']);
});
const day='2026-11-03',snap=(platform,store,raw,at,dayValue=day)=>({day:dayValue,platform,store,at,origin:'https://example.invalid',rows:[{label:'订单数',raw,unit:'单'}]});
test('daily report keeps the latest value per platform and store; does not mix other days',()=>{
 const data=[snap('meituan','一店','28',1),snap('meituan','一店','31',2),snap('meituan','一店','100',3,'2026-11-04'),snap('taobao','一店','16',2),snap('meituan','二店','10',2)];
 assert.deepEqual(daily(data,day).map(x=>x.raw).sort(),['10','16','31']);
 assert.deepEqual(daily(data,'2026-11-01'),[]);
});
test('exports exact values and incomplete platform coverage, escapes text, never creates spreadsheet formulas',async()=>{
 const rows=[snap('meituan','=1+2 <一店>','31',2)];
 for(const [format,name] of [['docx','word/document.xml'],['xlsx','xl/worksheets/sheet1.xml']]){
  const zip=await JSZip.loadAsync(await buildReport(rows,day,format),{checkCRC32:true});
  const xml=await zip.file(name).async('string');
  assert.match(xml,/=1\+2 &lt;一店&gt;/);assert.match(xml,/未采集：淘宝闪购、京东外卖/);assert.match(xml,/>31</);assert(!xml.includes('<f>'));
 }
 assert.throws(()=>buildReport([],day,'docx'),/没有已确认/);
});
