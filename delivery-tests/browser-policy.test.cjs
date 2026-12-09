const test=require('node:test'),assert=require('node:assert/strict');
const {platforms}=require('../delivery/platforms.cjs');
const {allowedNavigation,allowedStorage,compatibleUserAgent,taobaoReportingBackoff}=require('../delivery/browser-policy.cjs');
test('merchant frame redirects work without relaxing main page or device permissions',()=>{
 const taobao=platforms.find(p=>p.id==='taobao'),meituan=platforms.find(p=>p.id==='meituan');
 assert(allowedNavigation('https://cf.aliyun.com/callback',taobao,false));
 assert(!allowedNavigation('https://cf.aliyun.com/callback',taobao,true));
 assert(!allowedNavigation('file:///C:/Windows',taobao,false));
 assert(!allowedNavigation('https://name:secret@outside.invalid',taobao,false));
 assert(!allowedNavigation('https://cf.aliyun.com/callback',meituan,false));
 const page='https://melody.shop.ele.me/';
 assert(allowedStorage(taobao,page,'https://cf.aliyun.com/','storage-access'));
 assert(allowedStorage(taobao,page,'https://login.taobao.com/','storage-access'));
 assert(!allowedStorage(taobao,page,'https://cf.aliyun.com.evil.invalid/','storage-access'));
 assert(!allowedStorage(taobao,page,'https://cf.aliyun.com/','media'));
 assert(!allowedStorage(taobao,'https://outside.invalid/','https://cf.aliyun.com/','storage-access'));
});
test('compatibility user agent keeps the real OS and Chromium version',()=>{
 const agent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 delivery-platform-monitor/0.3.0 Chrome/148.0.0.0 Electron/44.7.0 Safari/537.36';
 const compatible=compatibleUserAgent(agent,'外卖平台监控','0.3.0');
 assert(compatible.includes('Windows NT 10.0; Win64; x64'));
 assert(compatible.includes('Chrome/148.0.0.0'));
 assert(!compatible.includes('Electron/'));
 assert(!compatible.includes('delivery-platform-monitor/'));
});
test('only a burst of Taobao merchant reporting failures triggers temporary backoff',()=>{
 const gate=taobaoReportingBackoff(),now=100000;
 const report={url:'https://d-wgo.mmstat.com/report',resourceType:'ping',initiatorOrigin:'https://melody.shop.ele.me',error:'net::ERR_CONNECTION_CLOSED'};
 const spared=[
  {...report,resourceType:'script'},
  {...report,resourceType:'script',url:'https://log.mmstat.com/unrelated.js'},
  {...report,resourceType:'subFrame'},
  {...report,initiatorOrigin:'https://cfall.aliyun.com'},
  {...report,url:'https://melody.shop.ele.me/api/orders'},
  {...report,url:'https://log.mmstat.com.example.test/report'}
 ];
 for(const request of spared)for(let i=0;i<24;i++)gate.noteFailure(request,now);
 for(let i=0;i<23;i++)gate.noteFailure(report,now);
 assert.equal(gate.shouldBlock(report,now),false);
 gate.noteFailure(report,now+5000);
 assert.equal(gate.shouldBlock(report,now+5000),false);
 for(let i=0;i<23;i++)gate.noteFailure(report,now+5001);
 assert.equal(gate.shouldBlock(report,now+5001),true);
 assert.equal(gate.shouldBlock({...report,url:'https://gm.mmstat.com/trace',resourceType:'xhr'},now+5001),true);
 for(const request of spared)assert.equal(gate.shouldBlock(request,now+5001),false);
 assert.equal(gate.shouldBlock({...report,url:'https://log.mmstat.com/eg.js',resourceType:'script',initiatorOrigin:'https://napos-order-pc.faas.ele.me'},now+5001),false);
 assert.equal(gate.snapshot(now+5001).blocked,2);
 assert.equal(gate.shouldBlock(report,now+65001),false);
 assert.equal(gate.snapshot(now+65001).pausedUntil,null);
});
