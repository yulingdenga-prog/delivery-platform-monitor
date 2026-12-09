const {platforms}=require('./platforms.cjs');
class PlatformBatch{
 constructor({branchId,day,shops,collect,notify,finish}){
  Object.assign(this,{branchId,day,collect,notify,finish});this.status='running';this.cancelled=false;this.settled=false;
  this.rows=platforms.map(p=>({platform:p.id,name:p.name,store:shops[p.id],status:'pending',message:'等待采集',orders:null,file:''}));
 }
 snapshot(){return {branchId:this.branchId,day:this.day,status:this.status,busy:!this.settled,rows:this.rows.map(r=>({...r}))}}
 publish(){this.notify(this.snapshot())}
 guard(){if(this.cancelled)throw Error('本次一键采集已停止。')}
 cancel(message='已停止，已保存的订单保留。'){
  if(this.status!=='running')return;
  this.cancelled=true;this.status='paused';
  for(const row of this.rows)if(['running','pending'].includes(row.status)){row.status='paused';row.message=message}
  this.publish();
 }
 async run(){
  this.publish();
  try{
   for(const row of this.rows){
    this.guard();row.status='running';row.message='正在打开平台并核对日期';this.publish();
    try{
     const result=await this.collect(row,this,message=>{if(!this.cancelled&&row.message!==message){row.message=message;this.publish()}});
     this.guard();Object.assign(row,{status:'done',message:'已采集并生成 XLS'},result);
    }catch(e){if(this.cancelled)break;row.status='attention';row.message=e.message}
    this.publish();
   }
   if(!this.cancelled)this.status=this.rows.every(r=>r.status==='done')?'done':'partial';
  }catch(e){if(!this.cancelled)this.cancel(e.message)}
  finally{try{await this.finish()}finally{this.settled=true;this.publish()}}
 }
}
module.exports={PlatformBatch};
