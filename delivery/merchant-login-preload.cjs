function matchLoginPage(pages,raw){
 try{
  const url=new URL(raw);
  if(url.username||url.password)return null;
  const page=pages.find(p=>url.origin===p.origin&&url.pathname.replace(/\/$/,'')===p.route);
  return page?{...page,href:url.href}:null;
 }catch{return null}
}

function framesForLogin(page){
 if(!page.frameRoute)return [document];
 return [...document.querySelectorAll('iframe')]
  .filter(frame=>frame.checkVisibility({visibilityProperty:true,opacityProperty:true}))
  .map(frame=>frame.contentDocument)
  .filter(doc=>doc?.location?.origin===page.origin&&doc.location.pathname===page.frameRoute);
}

function loginFields(page){
 if(location.href!==page.href)return null;
 const documents=framesForLogin(page);
 if(documents.length!==1)return null;
 const [doc]=documents;
 const enabled=e=>e.localName==='input'&&e.checkVisibility({visibilityProperty:true,opacityProperty:true})&&!e.matches(':disabled')&&!e.readOnly;
 const accounts=[...doc.querySelectorAll(page.account)].filter(e=>enabled(e)&&['text','email','tel'].includes(e.type)&&e.autocomplete!=='one-time-code');
 const passwords=[...doc.querySelectorAll(page.password)].filter(e=>enabled(e)&&e.type==='password'&&e.autocomplete!=='new-password');
 if(accounts.length!==1||passwords.length!==1)return null;
 const [account]=accounts,[password]=passwords;
 if(account.form!==password.form)return null;
 if(password.form?.getAttribute('action')&&new URL(password.form.action).origin!==page.origin)return null;
 return {doc,account,password};
}

function watchLogin(pages,ipc){
 const observed=new WeakSet();
 const dispatch=(page,type,args={})=>ipc.send('delivery:merchant-login',{href:page.href,type,...args});
 const gesture=e=>{
  if(!e.isTrusted)return;
  const page=matchLoginPage(pages,location.href);
  if(!page)return;
  const fields=loginFields(page);
  if(!fields){
   if(e.type==='click')setTimeout(()=>{if(loginFields(page))dispatch(page,'form-ready')},200);
   return;
  }
  if(e.target.ownerDocument!==fields.doc)return;
  const {account,password,doc}=fields;
  const click=e.type==='click',key=e.type==='keydown'&&!e.repeat;
  if((e.target===account||e.target===password)&&(click||key&&e.key==='ArrowDown')){
   const rect=e.target.getBoundingClientRect(),frame=doc.defaultView.frameElement?.getBoundingClientRect();
   dispatch(page,'choices',{anchor:{left:rect.left+(frame?.left||0),top:rect.top+(frame?.top||0),width:rect.width,height:rect.height},keyboard:!click});
   return;
  }
  if(click||key&&(e.key==='Escape'||e.target===account||e.target===password))dispatch(page,'dismiss');
  const button=click?e.target.closest?.('button,input[type="submit"]'):null;
  const submitButton=button&&!button.matches(':disabled')&&(
   button.type==='submit'&&button.form&&button.form===password.form||page.submit&&button.matches(page.submit)
  )&&(!button.getAttribute('formaction')||new URL(button.formAction).origin===page.origin);
  const enter=key&&e.key==='Enter'&&(e.target===account||e.target===password);
  if(!submitButton&&!enter)return;
  const name=account.value.trim();
  if(name&&name.length<=256&&password.value&&password.value.length<=1024)dispatch(page,'submit',{account:name,password:password.value});
 };
 const closeOnScroll=e=>{
  const page=e.isTrusted&&matchLoginPage(pages,location.href);
  if(page)dispatch(page,'dismiss');
 };
 const watchDocument=doc=>{
  if(observed.has(doc))return;
  observed.add(doc);
  for(const name of ['click','keydown'])doc.addEventListener(name,gesture,true);
  doc.addEventListener('scroll',closeOnScroll,{capture:true,passive:true});
 };
 const watchFrames=()=>{
  const page=matchLoginPage(pages,location.href);
  if(page?.frameRoute)for(const doc of framesForLogin(page))watchDocument(doc);
 };
 watchDocument(document);
 document.addEventListener('load',event=>{if(event.target.localName==='iframe')watchFrames()},true);
 window.addEventListener('hashchange',watchFrames);
 watchFrames();
}

if(typeof document==='undefined'){
 module.exports={matchLoginPage,framesForLogin,loginFields};
}else if(process.isMainFrame){
 const {ipcRenderer}=require('electron');
 void ipcRenderer.invoke('delivery:merchant-login-pages').then(pages=>{if(pages?.length)watchLogin(pages,ipcRenderer)}).catch(()=>{});
}
