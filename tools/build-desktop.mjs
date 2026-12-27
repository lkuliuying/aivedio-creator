import {build} from 'esbuild';
import {writeFile} from 'node:fs/promises';
import {deflateSync,crc32} from 'node:zlib';
await Promise.all(['main','preload'].map(name=>build({
  entryPoints:['desktop/'+name+'.ts'], bundle:true, platform:'node',target:'node24',
  format:name==='main'?'esm':'cjs',external:['electron'],
  outfile:'desktop/dist/'+name+(name==='main'?'.mjs':'.cjs'),
})));

// The same amber play mark for the notification area, title bar and installer.
const n=256, stride=1+4*n, pixels=Buffer.alloc(stride*n);
for(let iy=0;iy<n;iy++)for(let ix=0;ix<n;ix++){
  const x=ix-128,y=iy-128,k=iy*stride+ix*4+1;
  if(Math.hypot(Math.max(0,Math.abs(x)-66),Math.max(0,Math.abs(y)-66))>56)continue;
  const u=x*.866+y*.5,v=y*.866-x*.5;
  const bright=(Math.abs(u)<76 && Math.abs(v)<74 && (Math.abs(v)>52 || Math.abs(u)>54))||
    (x>-22&&x<46&&Math.abs(y)<(46-x)*.575);
  pixels.set(bright?[249,176+Math.round(y*.22),92,255]:[31,31,32,255],k);
}
function chunk(tag,bytes){
  const data=Buffer.concat([Buffer.from(tag),bytes]);
  const b=Buffer.alloc(12+bytes.length);
  b.writeUInt32BE(bytes.length);data.copy(b,4);b.writeUInt32BE(crc32(data),b.length-4);return b;
}
const header=Buffer.alloc(13);header.writeUInt32BE(n);header.writeUInt32BE(n,4);header[8]=8;header[9]=6;
const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
const ico=Buffer.alloc(22);ico[2]=1;ico[4]=1;ico[10]=1;ico[12]=32;ico.writeUInt32LE(png.length,14);ico[18]=22;
await writeFile('desktop/icon.png',png);
await writeFile('desktop/icon.ico',Buffer.concat([ico,png]));
