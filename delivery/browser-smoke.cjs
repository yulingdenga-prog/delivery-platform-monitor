const assert=require('node:assert/strict');
function response(raw){
 const url=new URL(raw);
 if(url.pathname==='/pending-image')return new Promise(()=>{});
 if(url.hostname==='frame.fixture.invalid')return new Response(null,{status:302,headers:{Location:'https://validation.fixture.invalid/complete'}});
 if(url.hostname==='validation.fixture.invalid')return new Response('<!doctype html><html><body>Test callback complete</body></html>',{headers:{'Content-Type':'text/html'}});
 return new Response('<!doctype html><html><body><h1>Merchant test</h1><iframe src="https://frame.fixture.invalid/start"></iframe><img src="/pending-image"></body></html>',{headers:{'Content-Type':'text/html'}});
}
async function run({win,invoke,wait}){
 await win.webContents.executeJavaScript("document.querySelector('[data-platform=taobao]').click()");
 const contents=()=>require('electron').webContents.getAllWebContents().find(w=>/^https:\/\/(?:melody\.)?shop\.ele\.me\//.test(w.getURL()));
 await wait(()=>contents()&&win.webContents.executeJavaScript("!document.getElementById('start-orders').disabled"));
 const wc=contents();
 await wait(()=>wc.mainFrame.framesInSubtree.some(f=>f.url==='https://validation.fixture.invalid/complete'));
 const frame=wc.mainFrame.framesInSubtree.find(f=>f.url==='https://validation.fixture.invalid/complete');
 assert.equal(await frame.executeJavaScript('document.body.innerText'),'Test callback complete');
 assert(!wc.getUserAgent().includes('Electron/'));
 assert(wc.getUserAgent().includes('Chrome/'+process.versions.chrome));
 assert.equal(await wc.mainFrame.executeJavaScript('navigator.userAgent'),wc.getUserAgent());
 assert(wc.isLoadingMainFrame(),'fixture retains a pending resource after DOM readiness');
 assert.equal((await invoke('state')).browser.loading,false);
 assert.equal(await wc.mainFrame.executeJavaScript('document.querySelector("h1").innerText'),'Merchant test');
 let blocked=false;
 wc.emit('will-redirect',{url:'https://outside.fixture.invalid/?token=qa-private',isMainFrame:true,preventDefault:()=>{blocked=true}});
 assert(blocked,'main-frame restrictions must still apply');
 const diagnostic=await invoke('browser:diagnostic');
 assert(diagnostic.issues.some(r=>r.host==='outside.fixture.invalid'&&r.kind==='navigation'));
 assert(!JSON.stringify(diagnostic).includes('qa-private'));
}
module.exports={response,run};
