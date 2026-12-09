class SessionCheckpoints{
 constructor(delay=1500){
  this.delay=delay;
  this.sessions=new Map();
 }
 track(session){
  if(this.sessions.has(session))return;
  this.sessions.set(session,{timer:null,pending:null,savedAt:null,failedAt:null});
  // Chromium owns the cookie data and its expiry rules. Only ask it to flush its own store.
  session.cookies.on('changed',()=>this.schedule(session));
 }
 schedule(session){
  const state=this.sessions.get(session);
  if(!state||state.timer)return;
  state.timer=setTimeout(()=>{state.timer=null;void this.flush(session).catch(()=>{})},this.delay);
  state.timer.unref();
 }
 flush(session){
  const state=this.sessions.get(session);
  clearTimeout(state.timer);
  state.timer=null;
  const write=async()=>{
   try{
    session.flushStorageData();
    await session.cookies.flushStore();
    state.savedAt=new Date().toISOString();state.failedAt=null;
   }catch(e){state.failedAt=new Date().toISOString();throw e}
  };
  state.pending=(state.pending||Promise.resolve()).then(write,write);
  return state.pending;
 }
 async flushAll(){await Promise.all([...this.sessions.keys()].map(session=>this.flush(session)))}
 status(session){
  const state=this.sessions.get(session);
  return state?{savedAt:state.savedAt,failedAt:state.failedAt}:null;
 }
}

module.exports={SessionCheckpoints};
