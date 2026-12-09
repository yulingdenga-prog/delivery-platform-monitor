// Reproducible unsigned launcher branding. App versions stay in app.asar so the
// launcher can remain unchanged across application-only updates.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),pkg=require(path.join(root,'package.json'));
assert.equal(pkg.build.win.signExecutable,false,'Signed builds need the signing pipeline');
assert(!pkg.build.electronFuses,'Do not replace a runtime with configured security fuses');
const source=path.join(root,'node_modules/electron/dist/electron.exe'),dest=path.join(root,'release/win-unpacked',pkg.build.productName+'.exe'),icon=path.join(root,'delivery/icon.ico');
assert(fs.existsSync(path.join(path.dirname(dest),'resources/app.asar')),'Build the complete application first');
const original=fs.readFileSync(source),ico=fs.readFileSync(icon);assert.equal(original.subarray(0,2).toString(),'MZ');assert.equal(original.readUInt16LE(original.readUInt32LE(0x3c)+4),0x8664);assert.equal(ico.readUInt16LE(2),1);
// The installed resource editor does not accept a Chinese EXE path. Edit in an
// ASCII temporary folder, then copy the checked result to its final Chinese name.
const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'delivery-monitor-brand-')),stage=path.join(temp,'launcher.exe'),stageIcon=path.join(temp,'icon.ico');
let branded;
try{
 fs.copyFileSync(source,stage);fs.copyFileSync(icon,stageIcon);
 execFileSync(require.resolve('electron-winstaller/vendor/rcedit.exe'),['launcher.exe','--set-icon','icon.ico','--set-version-string','ProductName',pkg.build.productName,'--set-version-string','FileDescription','外卖平台监控','--set-version-string','OriginalFilename',pkg.build.productName+'.exe','--set-version-string','InternalName','DeliveryPlatformMonitor'],{cwd:temp,windowsHide:true,stdio:'pipe'});
 branded=fs.readFileSync(stage);
}finally{for(const file of [stage,stageIcon])if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(temp)}
const count=ico.readUInt16LE(4);
assert(!branded.equals(original),'The launcher must be branded');
for(let i=0;i<count;i++){const p=6+i*16,size=ico.readUInt32LE(p+8),offset=ico.readUInt32LE(p+12);assert(branded.includes(ico.subarray(offset,offset+size)),'Brand icon payload is missing from launcher resources')}
fs.writeFileSync(dest,branded);
console.log('Embedded launcher icon: '+createHash('sha256').update(branded).digest('hex'));
