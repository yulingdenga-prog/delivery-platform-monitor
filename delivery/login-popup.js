const $=id=>document.getElementById(id);
let token=0;
const act=(action,id)=>void window.loginPopup.act(token,action,id);
window.loginPopup.onState(state=>{
 token=state.token;
 const choices=state.type==='choices';
 $('title').textContent=choices?'已保存的账号':state.updating?'更新已保存的密码？':'保存账号密码？';
 $('scope').textContent=state.platform+' · '+state.branch;
 $('choices').hidden=!choices;
 $('save-box').hidden=choices;
 $('error').hidden=true;
 $('choices').replaceChildren();
 if(choices){
  for(const {id,account} of state.accounts){
   const button=document.createElement('button');
   button.type='button';button.className='choice';button.textContent=account;button.title=account;
   button.onclick=()=>act('fill',id);$('choices').append(button);
  }
  if(state.keyboard)$('choices').firstElementChild?.focus();
 }else{
  $('account').textContent=state.account;
  $('save').textContent=state.updating?'更新':'保存';
 }
});
window.loginPopup.onError(message=>{$('error').textContent=message;$('error').hidden=false});
for(const id of ['skip','dismiss'])$(id).onclick=()=>act('dismiss');
$('save').onclick=()=>act('save');
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'){act('dismiss');return}
 if(!['ArrowDown','ArrowUp'].includes(event.key)||$('choices').hidden)return;
 const buttons=[...$('choices').children];
 if(!buttons.length)return;
 event.preventDefault();
 const index=buttons.indexOf(document.activeElement),direction=event.key==='ArrowDown'?1:-1;
 buttons[(index+direction+buttons.length)%buttons.length].focus();
});
