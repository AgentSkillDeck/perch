const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path'); const os = require('os');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'echo-base-')));
app.dock && app.dock.hide();
const [inDir, outDir] = process.argv.slice(-2);
function decode(buf){ // PCM16 mono 44-byte header from say
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); let o=12, rate=0;
  while (o+8<=buf.length){ const id=buf.toString('ascii',o,o+4), size=dv.getUint32(o+4,true);
    if(id==='fmt ') rate=dv.getUint32(o+12,true);
    if(id==='data'){ const n=size/2, s=new Array(n); for(let i=0;i<n;i++) s[i]=dv.getInt16(o+8+i*2,true)/32768; return {s, rate}; }
    o+=8+size+(size&1);} }
function encode(s, rate){ const b=Buffer.alloc(44+s.length*2); b.write('RIFF',0); b.writeUInt32LE(36+s.length*2,4); b.write('WAVE',8); b.write('fmt ',12); b.writeUInt32LE(16,16); b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(rate,24); b.writeUInt32LE(rate*2,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34); b.write('data',36); b.writeUInt32LE(s.length*2,40); s.forEach((v,i)=>b.writeInt16LE(Math.round(Math.max(-1,Math.min(1,v))*32767),44+i*2)); return b; }
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, focusable: false, x: -6000, y: -6000, webPreferences: { backgroundThrottling: false } });
  await w.loadURL('about:blank');
  await w.webContents.executeJavaScript(fs.readFileSync(path.join(__dirname,'bundle.js'),'utf8'));
  for (const f of fs.readdirSync(inDir).filter(f=>f.endsWith('.wav'))) {
    const {s, rate} = decode(fs.readFileSync(path.join(inDir,f)));
    const out = await w.webContents.executeJavaScript(`renderOld(${JSON.stringify(s)}, ${rate}, 7)`);
    if (out) fs.writeFileSync(path.join(outDir, f.replace('.wav','-v019.wav')), encode(out, rate));
    console.log(f, out ? out.length : 'null');
  }
  app.quit();
});
