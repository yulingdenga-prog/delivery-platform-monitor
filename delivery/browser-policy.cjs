const {safeUrl}=require('./platforms.cjs');
const validationHosts=new Set(['ynuf.aliapp.org','us.ynuf.aliapp.org','cf.aliyun.com','cfall.aliyun.com','g.alicdn.com']);
const reportingHosts=new Set(['d-wgo.mmstat.com','gm.mmstat.com','log.mmstat.com']);
const reportingFilter={urls:[...reportingHosts].map(host=>'https://'+host+'/*')};
const reportingTypes=new Set(['image','ping','xhr']);
const reportingOrigins=new Set(['https://melody.shop.ele.me','https://napos-order-pc.faas.ele.me']);
function webUrl(raw){
 try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password?u:null}catch{return null}
}
function allowedNavigation(raw,platform,isMainFrame=true){
 // Authentication frames follow ordinary HTTPS redirects without moving the app's main page.
 if(platform.id==='taobao'&&!isMainFrame)return !!webUrl(raw);
 return !!safeUrl(raw,platform);
}
function allowedStorage(platform,page,request,permission){
 if(platform.id!=='taobao'||!['storage-access','top-level-storage-access'].includes(permission)||!safeUrl(page,platform))return false;
 const u=webUrl(request);
 return !!u&&(!!safeUrl(request,platform)||validationHosts.has(u.hostname));
}
function compatibleUserAgent(agent,appName,version){
 return agent.replace(' '+appName+'/'+version,'').replace(/\sdelivery-platform-monitor\/[^\s]+/g,'').replace(/\sElectron\/[^\s]+/g,'');
}
function isTaobaoReporting(request){
 const url=webUrl(request.url);
 if(!url||!reportingHosts.has(url.hostname))return false;
 if(!reportingTypes.has(request.resourceType))return false;
 if(request.initiatorOrigin!==undefined)return reportingOrigins.has(request.initiatorOrigin);
 try{return reportingOrigins.has(webUrl(request.frame?.url)?.origin)}catch{return false}
}
function taobaoReportingBackoff(){
 let windowStart=null,failures=0,pausedUntil=0,blocked=0;
 return {
  noteFailure(request,now=Date.now()){
   if(now<pausedUntil||!/^net::ERR_(?:CONNECTION_(?:CLOSED|RESET|ABORTED|REFUSED|TIMED_OUT)|TIMED_OUT|NAME_NOT_RESOLVED)$/.test(request.error)||!isTaobaoReporting(request))return;
   if(windowStart===null||now-windowStart>=5000){windowStart=now;failures=0}
   if(++failures===24){pausedUntil=now+60000;windowStart=null}
  },
  shouldBlock(request,now=Date.now()){
   if(now>=pausedUntil||!isTaobaoReporting(request))return false;
   blocked++;return true;
  },
  snapshot(now=Date.now()){
   return {blocked,pausedUntil:now<pausedUntil?new Date(pausedUntil).toISOString():null};
  }
 };
}
module.exports={allowedNavigation,allowedStorage,compatibleUserAgent,reportingFilter,isTaobaoReporting,taobaoReportingBackoff};
