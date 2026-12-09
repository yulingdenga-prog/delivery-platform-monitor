const {ipcRenderer,contextBridge}=require('electron');
contextBridge.exposeInMainWorld('delivery',{
 call:(action,args)=>ipcRenderer.invoke('delivery:call',action,args),
 onUpdate:fn=>{const listener=(_event,data)=>fn(data);ipcRenderer.on('delivery:update',listener);return ()=>ipcRenderer.removeListener('delivery:update',listener)},
 onOrders:fn=>{const listener=(_event,data)=>fn(data);ipcRenderer.on('delivery:orders',listener);return ()=>ipcRenderer.removeListener('delivery:orders',listener)},
 onWorkbook:fn=>{const listener=()=>fn();ipcRenderer.on('delivery:workbook',listener);return ()=>ipcRenderer.removeListener('delivery:workbook',listener)},
 onMerchantPointer:fn=>{const listener=()=>fn();ipcRenderer.on('delivery:merchant-pointer',listener);return ()=>ipcRenderer.removeListener('delivery:merchant-pointer',listener)},
 onBatch:fn=>{const listener=(_event,data)=>fn(data);ipcRenderer.on('delivery:batch',listener);return ()=>ipcRenderer.removeListener('delivery:batch',listener)}
});
