const $=id=>document.getElementById(id),host=$('host');
const esc=v=>String(v??'').replace(/[<>&"']/g,s=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[s]));
let data,screen='welcome',current=null,reportRequest=0;
let loginPending=false;
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
const fmt=at=>new Date(at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const title=id=>data?.platforms.find(p=>p.id===id)?.name||id;
async function call(action,args){const r=await window.delivery.call(action,args);if(!r.ok)throw Error(r.error);return r.data}
function notice(text='',err=false){const el=$('notice');el.hidden=!text;el.textContent=text;el.classList.toggle('error',err)}
const fail=e=>notice(e.message,true);
const sidebar=$('sidebar'),sidebarToggle=$('sidebar-toggle'),sidebarPin=$('sidebar-pin');
let sidebarPinned=false,sidebarOpen=false,lastBounds='';
try{sidebarPinned=localStorage.getItem('sidebarPinned')==='true'}catch{}

function sync(){
 const browser=screen==='browser';
 const {left,top,width,height}=host.getBoundingClientRect();
 const bounds=browser?{visible:true,x:left,y:top,width,height,sidebarHover:sidebarOpen&&!sidebarPinned}:{visible:false};
 const key=JSON.stringify(bounds);
 if(lastBounds===key)return;
 lastBounds=key;
 void call('bounds',bounds).catch(()=>{if(lastBounds===key)lastBounds=''});
}
function setSidebarOpen(open){
 sidebarOpen=sidebarPinned||open;
 document.body.classList.toggle('sidebar-open',sidebarOpen);
 $('sidebar-controls').hidden=!sidebarOpen;
 sidebarToggle.setAttribute('aria-expanded',String(sidebarOpen));
 sidebarToggle.title=sidebarPinned?'侧栏已固定':sidebarOpen?'收起侧栏':'展开侧栏';
 sidebarToggle.setAttribute('aria-label',sidebarToggle.title);
 sidebarToggle.disabled=sidebarPinned;
 sidebarPin.hidden=!sidebarOpen;
 sidebarPin.textContent=sidebarPinned?'取消固定':'固定侧栏';
 sidebarPin.setAttribute('aria-pressed',String(sidebarPinned));
 sync();
}
sidebar.addEventListener('pointerenter',event=>{if(event.pointerType==='mouse')setSidebarOpen(true)});
sidebar.addEventListener('pointerleave',event=>{if(event.pointerType==='mouse'&&!sidebar.querySelector('select:open'))setSidebarOpen(false)});
sidebarToggle.onclick=()=>setSidebarOpen(!sidebarOpen);
sidebarPin.onclick=()=>{
 sidebarPinned=!sidebarPinned;
 try{localStorage.setItem('sidebarPinned',String(sidebarPinned))}catch{}
 setSidebarOpen(true);
};
sidebar.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&sidebarOpen&&!sidebarPinned&&!event.defaultPrevented){
  sidebarToggle.focus();
  setSidebarOpen(false);
 }
});
document.addEventListener('pointerdown',event=>{if(sidebarOpen&&!sidebarPinned&&!sidebar.contains(event.target))setSidebarOpen(false)});
window.delivery.onMerchantPointer(()=>{if(sidebarOpen&&!sidebarPinned)setSidebarOpen(false)});
setSidebarOpen(sidebarPinned);

function show(key,heading){
 const browser=key==='browser';
 screen=key;
 reportRequest++;
 $('heading').textContent=heading;
 document.body.classList.toggle('platform-view',browser);
 $('workspace-header').hidden=browser;
 $('browser').hidden=!browser;
 $('workspace').hidden=browser;
 $('platform-actions').hidden=!browser;
 const message=$('notice');
 if(browser)$('sidebar-notice').append(message);
 else $('workspace-header').after(message);
 for(const button of document.querySelectorAll('nav button')){
  const selected=browser?button.dataset.platform===current?.id&&!!current:button.id===key;
  if(selected)button.setAttribute('aria-current','page');
  else button.removeAttribute('aria-current');
 }
 sync();
}
function paintBrowser(s){
 if(!s)return;const prior=current;current=s;
 if(document.activeElement!==$('address')&&(prior?.id!==s.id||prior?.address!==s.address||!$('address').value))$('address').value=s.address;
 $('back').disabled=batchViewing||!s.canBack;
 for(const id of ['home','reload','address'])$(id).disabled=batchViewing;
 $('address-form').querySelector('button').disabled=batchViewing;
 $('start-orders').hidden=false;
 $('start-orders').disabled=batchViewing||s.parked||s.loading||!!s.error||s.loginRequired;
 const loginTools=$('login-tools');
 loginTools.hidden=!s.supportedLogin;
 if(prior?.id!==s.id||prior.branchId!==s.branchId||!s.supportedLogin)loginTools.open=false;
 $('fill-login').hidden=!s.savedLogin;
 for(const id of ['fill-login','save-login'])$(id).disabled=batchViewing||loginPending||s.loading||!!s.error;
 host.classList.toggle('is-parked',Boolean(s.parked));
 $('parked-page').hidden=!s.parked;
 $('parked-message').textContent=s.parkedReason||'点击下方按钮打开当前平台网页。';
 $('home').textContent=s.id==='meituan'?'经营页':'平台入口';
 const orderHint=s.id==='taobao'?'订单查询页选好今天和全部订单，点击「采集今日订单」。':'先在平台选好门店，进入「订单管理 → 全部订单」并选今天，点击「采集今日订单」。';
 $('start-orders').title=orderHint;
 const status=s.parked?'平台网页未加载':s.error||(s.loading?'正在加载网页…':s.loginRequired?'平台需要登录，请在右侧网页操作。':'');
 $('browser-state').textContent=status;
 $('browser-state').hidden=!status;
}
function selectPlatform(id){notice();call('platform',{id}).then(s=>{if(s?.id!==id)return;paintBrowser(s);show('browser',title(id))}).catch(fail)}
function paintBranches(state){
 data.branches=state;
 $('branch-picker').innerHTML=state.branches.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+'</option>').join('');
 $('branch-picker').value=state.selected;
}
async function changeBranch(action,args){
 const picker=$('branch-picker');picker.disabled=true;notice();
 try{
  const state=await call(action,args);paintBranches(state);
  const platform=orderScope.platform||'meituan';current=null;orderScope={platform,day:today()};orderOffset=0;lastOrders=null;
  const branch=state.branches.find(b=>b.id===state.selected);
  if(branch.shops[platform])orderScope.store=branch.shops[platform];
  if(state.browser)paintBrowser(state.browser);
  if(screen==='branches')branchesBoard();
  else if(screen==='orders')ordersBoard();
  else if(screen==='costs')await costsBoard();
  else if(screen==='report')report();
  else if(screen==='order-setup')orderSetup();
  else if(screen==='batch')batchBoard();
  notice('当前门店为「'+branch.name+'」。首次使用请在对应平台登录，后续会保留该门店的登录状态。');
 }catch(e){picker.value=data.branches.selected;fail(e)}
 finally{picker.disabled=false}
}
function branchesBoard(){
 show('branches','门店与登录');
 const state=data.branches,currentBranch=state.branches.find(b=>b.id===state.selected);
 const options=id=>state.brands.map(b=>'<option value="'+esc(b.id)+'" '+(b.id===id?'selected':'')+'>'+esc(b.name)+'</option>').join('');
 const branchOptions=state.branches.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+'</option>').join('');
 $('workspace').innerHTML='<section class="card"><h2>账号记忆</h2><p>「'+esc(currentBranch.name)+'」的账号按平台保存在本机。登录后可选择保存，下次打开登录页会填入对应账号。</p><ul id="saved-logins"></ul></section>'+
  '<section class="card"><h2>品牌管理</h2><p>先添加品牌，再为门店选择所属品牌。不同品牌各自保存商品成本，同品牌的门店共用本品牌成本。</p><form id="brand-add-form"><div class="form-row"><label>品牌名称<input id="brand-name" maxlength="120" placeholder="例如：示例餐饮" required></label></div><button id="brand-add">添加品牌</button></form><p>已有品牌：'+state.brands.map(b=>esc(b.name)).join('、')+'</p></section>'+
  '<section class="card"><h2>添加分店</h2><p>每个门店分别保存三个平台的登录状态。换店会暂停采集并释放上一家店的网页。</p><form id="branch-add-form"><div class="form-row"><label>所属品牌<select id="branch-brand">'+options(currentBranch.brandId)+'</select></label><label>门店名称<input id="branch-name" maxlength="120" placeholder="例如：示例餐厅一店" required></label></div><button class="primary" id="branch-add">添加并切换门店</button></form></section>'+
  '<section class="card"><h2>已添加门店</h2><p>选好左侧门店，再打开对应平台登录。修改品牌不会清除门店登录。</p><div class="table-wrap"><table><thead><tr><th>门店名称</th><th>所属品牌</th><th>已核对的美团门店</th><th>操作</th></tr></thead><tbody>'+state.branches.map(b=>'<tr><td>'+esc(b.name)+'</td><td>'+esc(state.brands.find(x=>x.id===b.brandId).name)+'</td><td>'+esc(b.shops.meituan||'首次采集时核对')+'</td><td><button data-branch="'+esc(b.id)+'" '+(b.id===state.selected?'disabled':'')+'>'+(b.id===state.selected?'当前门店':'切换门店')+'</button> <button data-rename="'+esc(b.id)+'">修改名称</button></td></tr>').join('')+'</tbody></table></div></section>'+
  '<section class="card"><h2>设置门店品牌</h2><p>暂停采集后修改，已有订单将按所选品牌的成本重新计算。</p><form id="branch-brand-form"><div class="form-row"><label>门店<select id="branch-brand-id">'+branchOptions+'</select></label><label>所属品牌<select id="branch-brand-value">'+options(currentBranch.brandId)+'</select></label></div><button id="branch-brand-save">保存品牌</button></form></section>'+
  '<section class="card"><h2>修改门店显示名称</h2><form id="branch-rename-form"><div class="form-row"><label>门店<select id="branch-edit-id">'+branchOptions+'</select></label><label>新的名称<input id="branch-edit-name" maxlength="120" required></label></div><button>保存名称</button></form></section>';
 const savedLogins=$('saved-logins');
 void call('login:list').then(rows=>{
  if(!savedLogins.isConnected||screen!=='branches'||data.branches.selected!==state.selected)return;
  savedLogins.innerHTML=rows.map(({id,accounts,unreadable})=>{
   const label='<strong>'+esc(title(id))+'</strong>';
   if(!accounts.length)return '<li>'+label+'<span>'+(unreadable?'无法读取账号记录':'未保存')+'</span>'+(unreadable?' <button type="button" data-forget-login="'+esc(id)+'">移除记录</button>':'')+'</li>';
   return accounts.map(account=>'<li>'+label+'<span class="saved-account">'+esc(account.account)+'</span> <button type="button" data-forget-login="'+esc(id)+'" data-login-id="'+esc(account.id)+'">移除</button></li>').join('');
  }).join('');
  for(const button of savedLogins.querySelectorAll('[data-forget-login]'))button.onclick=async()=>{
   button.disabled=true;
   try{
    if(await call('login:forget',{branchId:state.selected,platform:button.dataset.forgetLogin,id:button.dataset.loginId})&&screen==='branches'&&data.branches.selected===state.selected){
     branchesBoard();notice('已移除'+title(button.dataset.forgetLogin)+'的账号记忆。');
    }
   }catch(e){fail(e)}finally{button.disabled=false}
  };
 }).catch(fail);
 const refresh=async(action,args,message,button)=>{button.disabled=true;try{paintBranches(await call(action,args));branchesBoard();notice(message)}catch(e){fail(e);button.disabled=false}};
 $('brand-add-form').onsubmit=e=>{e.preventDefault();void refresh('brands:add',{name:$('brand-name').value},'品牌已添加，可为门店选择。',$('brand-add'))};
 $('branch-add-form').onsubmit=async e=>{e.preventDefault();const button=$('branch-add');button.disabled=true;await changeBranch('branches:add',{name:$('branch-name').value,brandId:$('branch-brand').value});if(button.isConnected)button.disabled=false};
 for(const button of document.querySelectorAll('[data-branch]'))button.onclick=()=>changeBranch('branches:select',{id:button.dataset.branch});
 const fillBrand=id=>{$('branch-brand-id').value=id;$('branch-brand-value').value=state.branches.find(b=>b.id===id).brandId};fillBrand(state.selected);$('branch-brand-id').onchange=()=>fillBrand($('branch-brand-id').value);
 $('branch-brand-form').onsubmit=e=>{e.preventDefault();void refresh('branches:brand',{id:$('branch-brand-id').value,brandId:$('branch-brand-value').value},'门店品牌已保存，订单毛利按该品牌成本重算。',$('branch-brand-save'))};
 const fillRename=id=>{$('branch-edit-id').value=id;$('branch-edit-name').value=state.branches.find(b=>b.id===id).name};fillRename(state.selected);$('branch-edit-id').onchange=()=>fillRename($('branch-edit-id').value);
 for(const button of document.querySelectorAll('[data-rename]'))button.onclick=()=>{fillRename(button.dataset.rename);$('branch-edit-name').focus()};
 $('branch-rename-form').onsubmit=e=>{e.preventDefault();void refresh('branches:rename',{id:$('branch-edit-id').value,name:$('branch-edit-name').value},'门店名称已保存。',e.submitter)};
}
function table(header,rows,className=''){return '<div class="table-wrap"><table class="'+esc(className)+'"><thead><tr>'+header.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'}
let refreshReport=null;
function report(){
 show('report','每日汇总');
 const view=reportRequest;
 const branch=data.branches.branches.find(b=>b.id===data.branches.selected);
 $('workspace').innerHTML='<section class="card"><div class="card-head"><h2>订单表汇总</h2><span class="pill">'+esc(branch.name)+'</span></div>'+
  '<p>同一天、同门店、同平台只显示最新生成的订单表。点击文件名展开预览，勾选后可合并导出。</p>'+
  '<div class="form-row"><label>数据日期<select id="report-day" aria-label="数据日期"></select></label>'+
  '<button id="report-reload">刷新列表</button><button id="report-export" class="primary" disabled>导出汇总 XLS</button><button id="report-folder">打开汇总文件夹</button><span id="report-selected" class="muted"></span></div>'+
  '<p id="report-message" role="status"></p><div id="report-files"><p class="empty">正在读取已生成的订单表…</p></div></section>';

 const chosen=new Set(),entries=new Map();
 let files=[],busy=false,signature=null,request=0;
 const currentView=()=>screen==='report'&&view===reportRequest;
 function showCount(){
  $('report-export').disabled=busy||!chosen.size;
  $('report-selected').textContent='已选 '+chosen.size+' 张';
 }
 function createReportEntry(initialFile){
  const entry=document.createElement('article');
  entry.className='report-file';
  entry.innerHTML='<input type="checkbox"><details><summary><strong></strong><span class="pill"></span>'+
   '<span class="report-meta"></span></summary><div class="report-preview"></div></details>';
  const check=entry.querySelector('input');
  const details=entry.querySelector('details'),body=entry.querySelector('.report-preview');
  const heading=entry.querySelector('strong'),platform=entry.querySelector('.pill'),meta=entry.querySelector('.report-meta');
  let file=initialFile,loadedId=null,loadingId=null,seq=0,sheet='',offset=0;
  async function load(nextSheet=sheet,nextOffset=offset){
   sheet=nextSheet;
   offset=nextOffset;
   const id=++seq,version=file.id;
   loadingId=version;
   if(!body.querySelector('table'))body.innerHTML='<p>正在读取表格…</p>';
   try{
    const r=await call('reports:preview',{id:version,sheet,offset});
    if(!currentView()||!entry.isConnected||id!==seq||file.id!==version)return;
    sheet=r.name;
    offset=r.offset;
    loadedId=version;
    body.innerHTML='<div class="actions"><label>工作表 <select aria-label="选择工作表">'+r.sheets.map(name=>'<option value="'+esc(name)+'">'+esc(name)+'</option>').join('')+'</select></label>'+
     '<button data-prev '+(r.offset===0?'disabled':'')+'>上一页</button><span>'+ (r.total?r.offset+1:0)+'–'+Math.min(r.offset+30,r.total)+' / '+r.total+'</span>'+
     '<button data-next '+(r.offset+30>=r.total?'disabled':'')+'>下一页</button></div>'+table(r.header,r.rows,'report-table');
    const select=body.querySelector('select');
    select.value=r.name;
    select.onchange=()=>void load(select.value,0);
    body.querySelector('[data-prev]').onclick=()=>void load(r.name,r.offset-30);
    body.querySelector('[data-next]').onclick=()=>void load(r.name,r.offset+30);
   }catch(e){
    if(currentView()&&entry.isConnected&&id===seq&&file.id===version)body.textContent=e.message;
   }finally{
    if(id===seq)loadingId=null;
   }
  }
  function update(next){
   const changed=file.id!==next.id;
   file=next;
   check.checked=chosen.has(file.id);
   check.setAttribute('aria-label','勾选 '+file.platformName+' '+file.store);
   heading.textContent=file.name;
   platform.textContent=file.platformName;
   meta.textContent=file.store+' · 数据日期 '+file.day+' · 生成于 '+fmt(file.modified);
   if(changed&&details.open)void load();
  }
  check.onchange=()=>{if(check.checked)chosen.add(file.id);else chosen.delete(file.id);showCount()};
  details.ontoggle=()=>{if(details.open&&loadedId!==file.id&&loadingId!==file.id)void load()};
  return {entry,update};
 }
 function paint(){
  const day=$('report-day').value,shown=files.filter(file=>file.day===day);
  const box=$('report-files');
  // Version IDs change on each export. Keep the displayed row keyed by its report scope.
  const next=new Map(shown.map(file=>[JSON.stringify([file.platform,file.store,file.day]),file]));
  for(const [key,row] of entries){
   if(next.has(key))continue;
   row.entry.remove();
   entries.delete(key);
  }
  box.querySelector('.empty')?.remove();
  for(const [key,file] of next){
   let row=entries.get(key);
   if(!row){
    row=createReportEntry(file);
    entries.set(key,row);
    box.append(row.entry);
   }
   row.update(file);
  }
  if(!shown.length)box.innerHTML='<p class="empty">这个日期还没有订单表。采集订单后会自动生成 XLS，也可以到「订单与毛利」手动生成。</p>';
  showCount();
 }
 async function refresh(){
  const id=++request;
  try{
   const r=await call('reports:list');
   if(!currentView()||id!==request)return;
   const nextSignature=r.files.map(file=>file.id).join(',');
   const oldDay=$('report-day').value;
   const days=[...new Set([today(),...r.files.map(file=>file.day)])].sort().reverse();
   const nextDay=days.includes(oldDay)?oldDay:r.files[0]?.day||today();
   const available=new Set(r.files.filter(file=>file.day===nextDay).map(file=>file.id));
   let dropped=false;
   for(const id of chosen)if(!available.has(id)){chosen.delete(id);dropped=true}
   $('report-message').textContent=dropped?'部分已选表格有新版本，请重新勾选。':r.unavailable?'部分旧目录暂时无法读取，请检查磁盘或网络连接。':'';
   if(signature===nextSignature)return;
   files=r.files;signature=nextSignature;
   $('report-day').innerHTML=days.map(day=>'<option value="'+esc(day)+'">'+esc(day)+'</option>').join('');
   $('report-day').value=nextDay;
   paint();
  }catch(e){if(currentView()&&id===request)fail(e)}
 }
 $('report-day').onchange=()=>{chosen.clear();$('report-message').textContent='';paint()};
 $('report-reload').onclick=()=>void refresh();
 $('report-folder').onclick=()=>call('reports:folder').catch(fail);
 $('report-export').onclick=async()=>{
  busy=true;showCount();
  try{
   const file=await call('reports:export',{ids:[...chosen]});
   if(currentView())notice('已导出 '+file.split(/[\\/]/).pop());
  }catch(e){if(currentView())fail(e)}
  finally{busy=false;if(currentView())showCount()}
 };
 refreshReport=refresh;
 void refresh();
}
async function settings(){
 show('settings','设置');
 const view=reportRequest;
 $('workspace').innerHTML='<section class="card"><h2>表格保存位置</h2><p>订单 XLS 按美团外卖、淘宝闪购、京东外卖分文件夹保存。合并后的 XLS 放在「汇总」文件夹。</p>'+
  '<p class="setting-path" id="save-directory">正在读取…</p><div class="actions"><button class="primary" id="choose-directory" disabled>选择文件夹</button><button id="open-directory" disabled>打开文件夹</button><button id="reset-directory" disabled>恢复默认</button></div>'+
  '<p>更改位置后，新表格存入新目录，旧表格仍可在「每日汇总」中查看。</p></section>';
 const currentView=()=>screen==='settings'&&view===reportRequest;
 const buttons=['choose-directory','open-directory','reset-directory'];
 let config;
 function paint(){
  $('save-directory').textContent=config.directory;
  for(const id of buttons)$(id).disabled=false;
  $('reset-directory').disabled=config.directory.toLowerCase()===config.defaultDirectory.toLowerCase();
 }
 async function change(action){
  for(const id of buttons)$(id).disabled=true;
  try{
   const next=await call(action);
   if(next){config=next;if(currentView())notice('已保存新的表格位置。')}
  }catch(e){if(currentView())fail(e)}
  finally{if(currentView())paint()}
 }
 config=await call('settings:get');
 if(!currentView())return;
 paint();
 $('choose-directory').onclick=()=>void change('settings:choose');
 $('reset-directory').onclick=()=>void change('settings:reset');
 $('open-directory').onclick=()=>call('settings:open').catch(fail);
}
function welcome(){
 show('welcome','外卖经营工作台');
 $('workspace').innerHTML='<section class="card"><h2>采集门店订单</h2><p>把鼠标移到窗口左边，在侧栏打开商家后台。完成平台登录后，可一键采集并在「每日汇总」查看表格。</p><div class="actions"><button class="primary" id="welcome-batch">一键采集本店全部平台</button></div></section>';
 $('welcome-batch').onclick=()=>batchBoard();
}
$('report').onclick=()=>{notice();report()};
$('settings').onclick=()=>{notice();settings().catch(fail)};
let paintBatch=null,batchViewing=false;
async function batchBoard(){
 show('batch','一键采集');notice();
 const view=reportRequest,branch=data.branches.branches.find(b=>b.id===data.branches.selected);
 $('workspace').innerHTML='<section class="card"><h2>采集本店三个平台</h2><p>'+esc(branch.name)+'：依次采集美团外卖、淘宝闪购、京东外卖，自动翻页并分别生成 XLS。请先在各平台完成首次登录；店名需与对应网页顶部一致。</p><form id="batch-form"><div class="form-row"><label>数据日期<input id="batch-day" type="date" value="'+esc(orderScope.day||today())+'" max="'+today()+'" required></label>'+data.platforms.map(p=>'<label>'+esc(p.name)+'完整店名<input id="batch-shop-'+p.id+'" maxlength="120" value="'+esc(branch.shops[p.id]||branch.name)+'" required></label>').join('')+'</div><div class="actions"><button class="primary" id="batch-go">开始一键采集</button><button type="button" id="batch-stop" disabled>停止一键采集</button></div></form><p id="batch-message" role="status"></p><div id="batch-results"></div><p>某个平台需要验证或补选日期时，会列出具体原因，其余平台继续采集。已完成的表格也可在「每日汇总」查看。</p></section>';
 const currentView=()=>screen==='batch'&&reportRequest===view;
 paintBatch=s=>{
  if(!currentView())return;
  if(s.branchId&&s.branchId!==branch.id)s={status:'idle',rows:[]};
  const busy=!!s.busy;
  for(const el of $('batch-form').querySelectorAll('input'))el.disabled=busy;
  $('batch-go').disabled=busy;$('batch-stop').disabled=!busy;
  if(busy){$('batch-day').value=s.day;for(const row of s.rows)$('batch-shop-'+row.platform).value=row.store}
  $('batch-message').textContent=({running:'正在采集，请勿操作平台网页。',done:'三个平台均已完成，可到「每日汇总」勾选合并。',partial:'部分平台需要处理，请看下方原因；处理后可再次一键采集。',paused:busy?'正在停止…':'已停止，已保存订单保留。'})[s.status]||'';
  const states={pending:'等待',running:'采集中',done:'完成',partial:'已生成，另有待补齐',attention:'需要处理',paused:'已停止'};
  $('batch-results').innerHTML=table(['平台','门店','状态','网页总订单数','已录入','待补齐','差额','说明 / 补齐办法'],(s.rows||[]).map(row=>[row.name,row.store,states[row.status]||row.status,row.expected??'未识别',row.orders??'—',row.issues??'—',row.difference??'未核验',row.message]));
 };
 $('batch-form').onsubmit=async e=>{
  e.preventDefault();$('batch-go').disabled=true;
  try{paintBatch(await call('batch:start',{day:$('batch-day').value,shops:Object.fromEntries(data.platforms.map(p=>[p.id,$('batch-shop-'+p.id).value]))}))}
  catch(e){fail(e);if(currentView())$('batch-go').disabled=false}
 };
 $('batch-stop').onclick=()=>call('batch:stop').catch(fail);
 try{const state=await call('batch:state');if(currentView())paintBatch(state)}catch(e){if(currentView())fail(e)}
}
$('batch').onclick=()=>batchBoard();
window.delivery.onBatch(state=>{
 if(state.branchId&&state.branchId!==data?.branches.selected)return;
 const row=state.rows.find(r=>r.status==='running');
 if(state.busy&&(screen==='batch'||batchViewing&&row?.platform!==current?.id)){
  batchViewing=true;show('browser','一键采集');
  void call('state').then(s=>{if(batchViewing&&s.branches.selected===state.branchId)paintBrowser(s.browser)}).catch(fail);
 }
 if(batchViewing){
  $('batch-progress').hidden=!state.busy;
  $('batch-progress-message').textContent=state.status==='paused'?'正在停止，已保存订单保留。':row?row.name+' · '+row.message:'正在完成一键采集…';
  if(!state.busy){batchViewing=false;paintBrowser(current);void call('state').then(s=>{paintBranches(s.branches);if(screen==='browser'||screen==='batch')void batchBoard()}).catch(fail)}
 }
 if(screen==='batch')paintBatch?.(state);
});
$('batch-progress-stop').onclick=()=>call('batch:stop').catch(fail);
window.delivery.onWorkbook(()=>{if(screen==='report')void refreshReport?.()});
for(const a of ['back','reload','home'])$(a).onclick=()=>{notice();call(a).catch(fail)};
$('reopen-page').onclick=()=>{notice();call('reload').catch(fail)};
$('address-form').onsubmit=e=>{e.preventDefault();notice();call('navigate',{url:$('address').value}).catch(fail)};

window.delivery.onUpdate(s=>{if(batchViewing||!current||s?.id===current.id)paintBrowser(s)});
let orderScope={},orderOffset=0,lastOrders=null,orderSeq=0,orderRefresh=null;
const money=n=>Number.isFinite(n)?(n/100).toFixed(2):'—';
const preciseCost=n=>Number.isFinite(n)?new Intl.NumberFormat('zh-CN',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:6}).format(n/100):'—';
function orderSetup(target=null){
 const replace=Boolean(target);
 const branch=data.branches.branches.find(b=>b.id===data.branches.selected);
 const platform=target?.platform||orderScope.platform||current?.id||'meituan',name=title(platform);
 notice();show('order-setup',replace?'重新采集':'采集今日订单');
 const detail=replace
  ?'<p><strong>'+esc(target.store)+' · '+esc(target.day)+'</strong></p><p>在'+esc(name)+'订单页只选这一天和全部状态，清空搜索条件。从第 1 页完整读完后，将用本轮数据替换该门店该日的订单，并更新 XLS。中途暂停或失败会保留原订单。</p>'
  :'<p>先在网页进入「订单管理 → '+(platform==='taobao'?'订单查询':'全部订单')+'」，选择今天、全部状态，清空搜索条件。软件会从第 1 页开始，自动补采，之后从首页检查新增。</p>';
 const storeField=replace?'':'<div class="form-row"><label>网页顶部完整门店名<input id="watch-store" maxlength="120" placeholder="按网页显示填写完整门店名" required value="'+esc(orderScope.platform===platform&&orderScope.store||branch.shops[platform]||branch.name||'')+'"></label></div>';
 const branchHint=platform==='jd'?'<p>先用网页顶部的门店选择器选中当前分店，再核对完整门店名。各门店会分别记住登录状态，可以登录同一个京东账号。</p>':'';
 $('workspace').innerHTML='<section class="card"><h2>'+(replace?'重新采集所选日期':'采集'+esc(name)+'今日全部订单')+'</h2>'+detail+branchHint+'<p>按顺序展开商品和费用，核对数量和预计收入；不读取顾客电话、地址或备注。</p><form id="watch-form">'+storeField+'<label><input id="watch-confirmed" type="checkbox" required> 我已核对网页门店、日期和筛选</label><div class="actions"><button id="watch-go" class="primary">'+(replace?'开始重新采集':'开始采集')+'</button><button id="watch-cancel" type="button">回平台核对筛选</button>'+(replace?'<button id="watch-return" type="button">返回订单表</button>':'')+'</div></form></section>';
 $('watch-cancel').onclick=()=>selectPlatform(platform);
 if(replace)$('watch-return').onclick=()=>ordersBoard();
 $('watch-form').onsubmit=async e=>{
  e.preventDefault();const b=$('watch-go');b.disabled=true;
  try{orderScope=await call('orders:start',{platform,store:target?.store||$('watch-store').value,day:target?.day,replace,confirmed:$('watch-confirmed').checked});branch.shops[platform]=orderScope.store;orderOffset=0;ordersBoard()}
  catch(e){fail(e);b.disabled=false}
 };
}
function ordersBoard(){
 show('orders',title(orderScope.platform||'meituan')+'订单与毛利');
 $('workspace').innerHTML='<section class="card"><div class="card-head"><h2>当日订单表</h2><span id="watch-status" class="pill">正在读取</span></div><p id="watch-message"></p><div class="form-row"><label>平台<select id="order-platform"><option value="meituan">美团外卖</option><option value="taobao">淘宝闪购</option><option value="jd">京东外卖</option></select></label><label>门店<select id="order-store" aria-label="门店"></select></label><label>数据日期<input id="order-day" type="date" value="'+esc(orderScope.day||today())+'"></label></div><div class="actions"><button id="open-meituan">回平台订单页</button><button id="stop-orders">暂停采集</button><button id="rescan-orders" disabled>重新采集</button><button id="export-orders" class="primary" disabled>生成 XLS</button><button id="order-folder">打开文件夹</button></div><p id="xls-status"></p><small>只改商品成本时，毛利会按生效日期重算；网页订单或金额有变化时再重新采集。</small></section><div id="order-tables"></div>';
 $('order-platform').value=orderScope.platform||'meituan';
 $('order-platform').onchange=()=>{orderScope={platform:$('order-platform').value,day:orderScope.day||today()};orderOffset=0;ordersBoard()};
 $('open-meituan').onclick=()=>selectPlatform(orderScope.platform||'meituan');
 $('stop-orders').onclick=()=>call('orders:stop').then(()=>refreshOrders()).catch(fail);
 $('rescan-orders').onclick=()=>orderSetup({...orderScope});
 $('export-orders').onclick=async()=>{const b=$('export-orders');b.disabled=true;try{await call('orders:export',orderScope);notice('已生成 XLS。')}catch(e){fail(e)}finally{b.disabled=false}};
 $('order-folder').onclick=()=>call('orders:folder',{platform:orderScope.platform}).catch(fail);
 $('order-store').onchange=()=>{orderScope.store=$('order-store').value;orderOffset=0;void refreshOrders()};
 $('order-day').onchange=()=>{if($('order-day').value){orderScope.day=$('order-day').value;orderOffset=0;void refreshOrders()}};
 void refreshOrders();
}
async function refreshOrders(){
 if(screen!=='orders'||$('repair-form'))return;
 const seq=++orderSeq;
 try{
  const s=await call('orders:state',{...orderScope,offset:orderOffset});
  if(screen!=='orders'||seq!==orderSeq||$('repair-form'))return;
  orderScope={platform:s.platform,store:s.store,day:s.day};lastOrders=s;
  const list=[...new Set([s.store,...s.stores].filter(Boolean))];
  const select=$('order-store');
  if(document.activeElement!==select){select.innerHTML=list.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('')||'<option>暂无门店记录</option>';if(s.store)select.value=s.store}
  const labels={idle:'未开始',backfill:'首次补采',rebuilding:'重新采集中',updating:'检查新订单',watching:'持续采集',partial:'部分数据已保存',paused:'已暂停',done:'采集完成'};
  $('watch-status').textContent=labels[s.watch.status]||s.watch.status;
  $('watch-message').textContent=(s.watch.store?s.watch.store+' · '+s.watch.day+' · ':'')+(s.watch.message||'进入所选平台订单页后，点击「采集今日订单」。');
  $('stop-orders').disabled=!['backfill','rebuilding','updating','watching'].includes(s.watch.status);
  $('rescan-orders').disabled=!s.store||s.watch.status==='rebuilding';
  $('export-orders').disabled=!s.summary.total;
  $('xls-status').textContent=s.exportNotice||'采集有变化时自动生成 XLS；本页显示最新入库数据。';
  const r=s.summary;
  const summaryRows=r.products.map(p=>[p.name,p.quantity,money(p.income),preciseCost(p.cost),money(p.incomeProfit),money(p.unitProfit),p.incomeSource,p.explanation]);
  const orderRows=r.orders.map(o=>[o.label,s.day+' '+o.time,o.items.map(i=>i.name+' × '+i.quantity+(i.components?.length?'【每套：'+i.components.map(c=>c.name+' × '+c.quantity).join('、')+'】':'')+(o.distributed?'（分摊 '+money(i.net)+'）':'')).join(' / '),money(o.income),preciseCost(o.cost),money(o.incomeProfit),money(o.actual),o.status||'未采到',o.allocationStatus,o.costStatus,o.explanation]);
  const issues=s.issues||[],shortPlatform={meituan:'美团',taobao:'淘宝',jd:'京东'}[s.platform];
  const issueLabel=x=>x.serial?shortPlatform+'第'+x.serial+'单':'第 '+x.page+' 页订单（流水号未采到）';
  const issueHtml=issues.length?'<section class="card"><h2>待补齐订单（'+issues.length+'）</h2><p>以下订单没有计入销量、实收及毛利。完整订单可以先生成 XLS，表中会注明待补齐数量。按本页缺项回平台核对后，可重新采集或手动补录。</p>'+issues.map((x,i)=>'<details><summary>'+esc(issueLabel(x))+' · '+esc(x.time||'时间未读到')+'</summary><p>'+esc(x.reason)+'</p><p>已读商品：'+esc(x.products.map(p=>p.name+' × '+(p.quantity??'未读到')).join(' / ')||'无')+'</p><p>定位信息：第 '+x.page+' 页'+(x.id?'，内部订单编号 '+esc(x.id):'')+'</p><button type="button" data-repair="'+i+'">补录这笔订单</button></details>').join('')+'<div id="order-repair"></div></section>':'';
  const a=s.audit,unknown=a?.difference===null,unlocated=a&&a.difference>issues.length?a.difference-issues.length:0;
  const countNote=!a?'尚未核对网页总数，请重新采集一次。':a.status==='running'?'正在采集，以下数量持续更新。':a.status==='matched'?'订单数量已对齐。':a.status==='interrupted'?'上次采集未结束，请继续采集核对。':unknown?'未识别网页总订单数，不能确认采全，请在平台全部订单页重试。':a.difference<0?'本地比网页多 '+(-a.difference)+' 单，请核对日期及全部状态筛选，必要时重新采集。':unlocated?'还有 '+unlocated+' 单未定位，请重新采集补齐，并核对平台全部订单筛选。':'请处理下方待补齐订单后核对数量。';
  const countHtml='<section class="card"><h2>订单数量核对</h2><p id="order-count-check">网页总数 '+(a?.expected??'未识别')+' 单 · 已录入 '+r.total+' 单 · 待补齐 '+issues.length+' 单 · 差额 '+(a?.difference??'未核验')+'</p><p>'+countNote+(a?' 核对时间 '+esc(new Date(a.at).toLocaleString('zh-CN')):'')+'</p></section>';
  const componentHtml=r.components?.length?'<section class="card"><h2>套餐组成成本</h2><p>按每套明细数量乘套餐份数计算各项用量。以下成本已包含在商品及整单成本中，收入不在这里重复统计。</p>'+table(['组成商品','所属套餐','使用数量','单件成本','实际成本合计','说明 / 补齐办法'],r.components.map(c=>[c.name,c.parents,c.quantity,preciseCost(c.unit),preciseCost(c.cost),c.explanation]),'bundle-cost-table')+'</section>':'';
  $('order-tables').innerHTML=countHtml+issueHtml+'<section class="card"><h2>商品汇总</h2><p>'+r.total+' 笔已采订单'+(issues.length?' · '+issues.length+' 笔待补齐未计入':'')+' · '+r.incomeOrders+' 笔按预计收入计入实收 · '+r.unmatched+' 笔待核对分摊 · '+r.unknown+' 笔成本不齐'+(r.excluded?' · '+r.excluded+' 笔退款或取消待核对':'')+'。打包费按商品金额比例计入各商品收入，全部支出按含打包费的商品金额比例扣除。</p>'+
   '<p>单个商品毛利 = 商品毛利 ÷ 今日售出数量。任一相关订单缺金额或成本时，对应汇总留空，请按「说明 / 补齐办法」处理。</p>'+
   table(['商品名称','今日售出数量总计','实收金额','该商品总实际成本','商品毛利','单个商品毛利','收入来源','说明 / 补齐办法'],summaryRows,'product-table')+
   '</section>'+componentHtml+'<section class="card"><h2>整单核算</h2><p>金额单位为元。实收及毛利按预计收入计算，实际结算仅供参考。</p>'+
   '<details class="status-help"><summary>如何理解状态、补齐数据</summary><p>「已送达」是平台配送状态。「分摊已对齐」表示各商品分摊收入合计等于整单预计收入。「单商品归集」表示整单收入直接归给唯一商品。</p><p>多商品订单分摊待核对时，若整单预计收入和成本齐全，整单毛利仍可使用；受影响的商品收入、商品毛利和单个商品毛利会留空。请按每行说明补齐商品金额或平台费用后重新采集。</p><p>成本待补齐时，请在「商品成本设置」录入说明中的商品名称及每件成本，生效日期不晚于订单日期。保存后会重新计算毛利。退款或取消订单需核对平台处理结果。</p></details>'+
   '<p>按平台每日流水号倒序排列。旧数据没有流水号时，需重新采集后显示。</p>'+table(['平台订单','下单时间','商品和数量','实收金额','整单成本','整单毛利','实际结算（参考）',(s.platform==='meituan'?'美团':title(s.platform))+'订单状态','金额分摊','成本核对','说明 / 补齐办法'],orderRows,'orders-table')+
   '<div class="actions"><button id="order-prev">上一页</button><span>'+ (r.total?orderOffset+1:0)+'–'+Math.min(orderOffset+30,r.total)+' / '+r.total+'</span><button id="order-next">下一页</button></div></section>';
  $('order-prev').disabled=orderOffset===0;$('order-next').disabled=orderOffset+30>=r.total;
  $('order-prev').onclick=()=>{orderOffset=Math.max(0,orderOffset-30);void refreshOrders()};
  $('order-next').onclick=()=>{orderOffset+=30;void refreshOrders()};
  document.querySelectorAll('[data-repair]').forEach(button=>button.onclick=()=>repairOrder(issues[Number(button.dataset.repair)],{...orderScope}));
 }catch(e){fail(e)}
}
async function repairOrder(issue,scope){
 if(['backfill','updating','rebuilding','watching'].includes(lastOrders?.watch?.status)){notice('请先暂停采集，再补录订单。',true);return}
 const host=$('order-repair');if(!host)return;
 const value=n=>n===null||n===undefined?'':String(n/100),input=(id,label,type,val,extra='')=>'<label>'+label+'<input id="'+id+'" type="'+type+'" value="'+esc(val)+'" '+extra+'></label>';
 host.innerHTML='<h3>补齐商品明细</h3><p>'+esc(issue.reason)+'。请按平台实际明细填写，缺失金额可留空，预计收入必须核对。多商品未补齐金额时，会保留整单实收，商品分摊仍提示待核对。</p><form id="repair-form"><div class="form-row">'+
 input('repair-id','内部订单编号','text',issue.id,'required pattern="[0-9]{8,30}" '+(issue.id?'readonly':''))+
 input('repair-serial','平台每日流水号','number',issue.serial??'','min="1" max="999999" step="1"')+
 input('repair-time','下单时间','time',issue.time,'required')+
 '<label>平台订单状态<select id="repair-status">'+['','已完成','已送达','已取消','订单已取消','已退款','全额退款','部分退款','退款中','配送中','待接单'].map(status=>'<option value="'+status+'" '+(status===issue.status?'selected':'')+'>'+(status||'状态未采到，请核对')+'</option>').join('')+'</select></label>'+
 input('repair-income','预计收入（元）','number',value(issue.estimated),'required step="0.01"')+
 input('repair-packing','打包费收入（元，可空）','number',value(issue.packaging),'min="0" step="0.01"')+
 input('repair-expenses','平台支出总额（元，可空）','number',value(issue.expenses),'min="0" step="0.01"')+
 '</div><p id="repair-refund" hidden><label><input type="checkbox" id="repair-exclude-confirmed">已在平台确认取消或退款，此单不计入商品销量和毛利</label>没有商品明细时，可删除全部商品行再保存。</p><datalist id="repair-names"></datalist><div id="repair-products"></div><div class="actions"><button type="button" id="repair-add">添加一行商品</button><button class="primary" id="repair-save">保存并重算</button><button type="button" id="repair-cancel">取消补录</button></div><p id="repair-error" role="alert"></p></form>';
 const statusChanged=()=>{const excluded=/退款|取消/.test($('repair-status').value);$('repair-refund').hidden=!excluded;$('repair-income').required=!excluded;if(!excluded)$('repair-exclude-confirmed').checked=false};$('repair-status').onchange=statusChanged;statusChanged();
 const locked=['order-store','order-platform','order-day','rescan-orders'];locked.forEach(id=>$(id).disabled=true);
 const add=p=>{
  if($('repair-products').children.length>=100)return;
  const line=document.createElement('div');line.className='form-row repair-product';
  line.innerHTML='<label>商品名称<input class="repair-name" list="repair-names" maxlength="160" value="'+esc(p?.name||'')+'" required></label><label>数量<input class="repair-qty" type="number" min="1" max="9999" step="1" value="'+esc(p?.quantity??'')+'" required></label><label>商品折后小计（元，可空）<input class="repair-price" type="number" min="0" step="0.01" value="'+value(p?.lineTotal)+'"></label><button type="button">删除这行</button>';
  line.insertAdjacentHTML('beforeend','<details '+(p?.components?.length?'open':'')+'><summary>套餐每套组成（可选）</summary><textarea class="repair-components" rows="2" maxlength="4000" placeholder="例如：烧鸭 x1，五花肉 x1">'+esc(p?.components?.map(c=>c.name+' x'+c.quantity).join('，')||'')+'</textarea></details>');
  line.querySelector('button').onclick=()=>line.remove();$('repair-products').append(line);
 };
 issue.products.forEach(add);for(let i=issue.products.length;i<Math.min(issue.expectedKinds||1,100);i++)add();
 $('repair-add').onclick=()=>add();
 const cancel=()=>{host.innerHTML='';locked.forEach(id=>$(id).disabled=false);void refreshOrders()};$('repair-cancel').onclick=cancel;
 $('repair-form').onsubmit=async e=>{
  e.preventDefault();const save=$('repair-save');save.disabled=true;
  const amount=el=>el.value.trim()===''?null:Math.round(Number(el.value)*100);
  const row={id:$('repair-id').value.trim(),serial:$('repair-serial').value?Number($('repair-serial').value):null,time:$('repair-time').value,estimated:amount($('repair-income')),actual:issue.actual,status:$('repair-status').value,excludeConfirmed:$('repair-exclude-confirmed').checked,category:issue.category,packaging:amount($('repair-packing')),expenses:amount($('repair-expenses')),products:[...document.querySelectorAll('.repair-product')].map(line=>({name:line.querySelector('.repair-name').value.trim(),quantity:Number(line.querySelector('.repair-qty').value),lineTotal:amount(line.querySelector('.repair-price')),componentText:line.querySelector('.repair-components').value.trim()}))};
  try{await call('orders:repair',{...scope,key:issue.key,row});cancel();notice('已补录并重算，XLS 将自动更新。')}catch(error){$('repair-error').textContent=error.message;save.disabled=false}
 };
 host.scrollIntoView({block:'start'});
 try{const costs=await call('orders:cost-list',{day:scope.day});if($('repair-names'))$('repair-names').innerHTML=[...new Set(costs.map(x=>x.name))].map(name=>'<option value="'+esc(name)+'"></option>').join('')}catch{}
}
async function costsBoard(){
 show('costs','商品成本设置');
 const view=reportRequest,state=data.branches,brands=state.brands,currentBranch=state.branches.find(b=>b.id===state.selected),cache=new Map(),pending=new Map();
 let selectedBrand=currentBranch.brandId;
 const currentView=()=>screen==='costs'&&reportRequest===view;
 $('workspace').innerHTML='<section class="card"><h2>填写商品成本</h2><p>按所属品牌保存成本。名称及规格按本品牌成本库匹配，保存后重新计算该品牌门店的毛利。</p><form id="cost-form"><div class="form-row"><label>所属品牌<select id="cost-brand">'+brands.map(b=>'<option value="'+esc(b.id)+'" '+(b.id===selectedBrand?'selected':'')+'>'+esc(b.name)+'</option>').join('')+'</select></label><label>商品名称<input id="cost-name" maxlength="160" list="cost-names" placeholder="输入或选择商品名称" required><datalist id="cost-names"></datalist></label><label>单件成本（元）<input id="cost-value" type="number" min="0" step="0.000001" required></label><label>生效日期<input id="cost-since" type="date" required value="'+today()+'"></label></div><button class="primary" id="save-cost">保存成本</button></form></section>'+
 '<section class="card"><div class="card-head"><h2>品牌成本列表</h2><input id="cost-search" type="search" aria-label="搜索所选品牌成本" placeholder="搜索所选品牌的商品"></div><p id="cost-description">点击品牌名展开列表，每页最多 20 条。</p><div id="cost-data">'+brands.map(b=>'<details class="brand-cost-group" data-cost-group="'+esc(b.id)+'"><summary>'+esc(b.name)+'成本列表</summary><div id="cost-brand-list-'+b.id+'"></div></details>').join('')+'</div></section>';
 const group=id=>document.querySelector('[data-cost-group="'+id+'"]');
 async function load(id,force=false){
  if(!force&&cache.has(id))return cache.get(id);if(pending.has(id))return pending.get(id);
  const job=(async()=>{
   const saved=await call('orders:cost-list',{brandId:id,day:orderScope.day||today()}),names=new Set(saved.map(p=>p.name));let extras=[];
   if(id===currentBranch.brandId){const s=await call('orders:state',orderScope);if(s.brandId===id){lastOrders=s;extras=[...s.summary.products.map(p=>({...p,category:'订单商品'})),...(s.summary.components||[]).map(p=>({...p,category:'套餐组成'}))]}}
   const extra=new Map(extras.filter(p=>!names.has(p.name)).map(p=>[p.name,p]));
   const entry={products:[...saved.map(p=>({...p,unit:p.cents})),...extra.values()],offset:0,query:id===selectedBrand?$('cost-search')?.value.trim()||'':'',saved:saved.length};cache.set(id,entry);return entry;
  })().finally(()=>pending.delete(id));pending.set(id,job);return job;
 }
 function render(id){
  if(!currentView())return;const entry=cache.get(id);if(!entry)return;
  const all=entry.products.map((p,i)=>({p,i})).filter(({p})=>(p.name+' '+p.category).includes(entry.query));
  entry.offset=Math.min(entry.offset,Math.max(0,Math.floor((all.length-1)/20)*20));
  const visible=all.slice(entry.offset,entry.offset+20),host=$('cost-brand-list-'+id);
  host.innerHTML='<div class="table-wrap"><table><thead><tr><th>商品名称</th><th>分类</th><th>单件成本（元）</th><th>生效日期</th></tr></thead><tbody>'+visible.map(({p,i})=>'<tr><td><button data-pick-cost="'+i+'">'+esc(p.name)+'</button></td><td>'+esc(p.category)+'</td><td>'+preciseCost(p.unit)+'</td><td>'+esc(p.since||'—')+'</td></tr>').join('')+'</tbody></table></div><div class="actions"><button data-cost-prev '+(entry.offset===0?'disabled':'')+'>上一页</button><span>'+ (all.length?entry.offset+1:0)+'–'+Math.min(entry.offset+20,all.length)+' / '+all.length+'</span><button data-cost-next '+(entry.offset+20>=all.length?'disabled':'')+'>下一页</button></div>';
  group(id).querySelector('summary').textContent=brands.find(b=>b.id===id).name+'成本列表（'+entry.products.length+' 条）';
  host.querySelector('[data-cost-prev]').onclick=()=>{entry.offset=Math.max(0,entry.offset-20);render(id)};host.querySelector('[data-cost-next]').onclick=()=>{entry.offset+=20;render(id)};
  for(const button of host.querySelectorAll('[data-pick-cost]'))button.onclick=()=>{
   const p=entry.products[Number(button.dataset.pickCost)];selectedBrand=id;$('cost-brand').value=id;$('cost-search').value=entry.query;void populateSelected();$('cost-name').value=p.name;$('cost-value').value=p.unit===null?'':String(p.unit/100);if(p.since)$('cost-since').value=p.since;$('cost-name').scrollIntoView({block:'center'});$('cost-value').focus();
  };
 }
 async function populateSelected(){
  const id=selectedBrand,entry=await load(id);if(!currentView()||selectedBrand!==id)return;
  $('cost-names').innerHTML=[...new Set(entry.products.map(p=>p.name))].map(name=>'<option value="'+esc(name)+'"></option>').join('');
  $('cost-description').textContent='当前编辑「'+brands.find(b=>b.id===id).name+'」，已保存 '+entry.saved+' 条成本。点击品牌名展开或收起，每页最多 20 条。';
  if(group(id).open)render(id);
 }
 for(const b of brands)group(b.id).ontoggle=async()=>{if(!group(b.id)?.open)return;try{await load(b.id);render(b.id)}catch(e){if(currentView())fail(e)}};
 $('cost-brand').onchange=()=>{selectedBrand=$('cost-brand').value;$('cost-name').value='';$('cost-value').value='';$('cost-search').value=cache.get(selectedBrand)?.query||'';void populateSelected().catch(fail)};
 $('cost-search').oninput=async()=>{try{const id=selectedBrand,entry=await load(id);if(!currentView()||id!==selectedBrand)return;entry.query=$('cost-search').value.trim();entry.offset=0;group(id).open=true;render(id)}catch(e){if(currentView())fail(e)}};
 $('cost-form').onsubmit=async e=>{
  e.preventDefault();const button=$('save-cost'),id=selectedBrand;button.disabled=true;
  try{await call('orders:cost',{brandId:id,name:$('cost-name').value,since:$('cost-since').value,value:$('cost-value').value});await load(id,true);if(currentView()){await populateSelected();if(group(id).open)render(id);notice('已保存「'+brands.find(b=>b.id===id).name+'」的商品成本。')}}catch(error){if(currentView())fail(error)}finally{if(currentView())button.disabled=false}
 };
 await populateSelected();
}


$('branch-picker').onchange=()=>changeBranch('branches:select',{id:$('branch-picker').value});
async function useLoginMemory(action,message){
 if(loginPending||!current?.supportedLogin)return;
 const {branchId,id:platform}=current;
 loginPending=true;paintBrowser(current);notice();
 try{
  if(await call(action,{branchId,platform})&&current?.branchId===branchId&&current.id===platform)notice(message);
 }catch(e){fail(e)}finally{loginPending=false;paintBrowser(current)}
}
$('save-login').onclick=()=>useLoginMemory('login:save','已在本机记住账号密码。');
$('fill-login').onclick=()=>useLoginMemory('login:fill','已填入账号密码，请在右侧网页登录。');
$('browser-diagnostic').onclick=()=>call('browser:diagnostic').then(saved=>{if(saved)notice('已导出脱敏网页诊断。')}).catch(fail);
$('branches').onclick=()=>{notice();branchesBoard()};
$('start-orders').onclick=()=>{orderScope={platform:current?.id,day:today()};orderSetup()};
$('orders').onclick=()=>{notice();ordersBoard()};
$('costs').onclick=()=>{notice();costsBoard().catch(fail)};
window.delivery.onOrders(()=>{if(screen==='orders'){clearTimeout(orderRefresh);orderRefresh=setTimeout(()=>void refreshOrders(),180)}});
new ResizeObserver(sync).observe(host);window.addEventListener('resize',sync);
call('state').then(s=>{data=s;$('version').textContent='v'+s.version;paintBranches(s.branches);
 $('platforms').innerHTML=s.platforms.map((p,i)=>'<button data-platform="'+esc(p.id)+'"><span class="nav-icon">'+['美','淘','京'][i]+'</span> '+esc(p.name)+'</button>').join('');
 document.querySelectorAll('[data-platform]').forEach(b=>b.onclick=()=>selectPlatform(b.dataset.platform));welcome();
}).catch(fail);
