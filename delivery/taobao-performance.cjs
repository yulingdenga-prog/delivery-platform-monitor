function configureReporting(){
 if(!['https://melody.shop.ele.me','https://napos-order-pc.faas.ele.me'].includes(location.origin))return;
 const key=Symbol.for('jfc.taobao.reporting');
 if(window[key]){window[key].configure();return}
 const state={attempts:0,configured:false};
 window[key]=state;
 const configure=()=>{
  state.attempts++;
  if(document.head)for(const [name,value] of [['aplus-cna-mode','LS']]){
   const meta=document.querySelector('meta[name="'+name+'"]')||document.createElement('meta');
   meta.name=name;meta.content=value;
   if(!meta.isConnected)document.head.prepend(meta);
  }
  const libraries=new Set([window.aplus,window.goldlog]);
  for(const library of libraries){
   if(typeof library?.setMetaInfo!=='function')continue;
   try{
    library.setMetaInfo('aplus-cna-mode','LS');
    state.configured=true;
   }catch{}
  }
 };
 state.configure=configure;
 const waitForLibrary=()=>{
  configure();
  if(!state.configured&&state.attempts<120)setTimeout(waitForLibrary,500);
 };
 waitForLibrary();
}
if(typeof window!=='undefined'){
 require('electron').contextBridge.executeInMainWorld({func:configureReporting});
}else{
 module.exports={reportingScript:'('+configureReporting.toString()+')()'};
}
