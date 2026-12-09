const {ipcRenderer,contextBridge}=require('electron');
contextBridge.exposeInMainWorld('loginPopup',{
 onState:callback=>{ipcRenderer.on('delivery:login-popup-state',(_event,state)=>callback(state))},
 onError:callback=>{ipcRenderer.on('delivery:login-popup-error',(_event,message)=>callback(message))},
 act:(token,action,id)=>ipcRenderer.invoke('delivery:login-popup-action',{token,action,id})
});
