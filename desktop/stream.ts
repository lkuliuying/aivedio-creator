import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { Readable } from 'node:stream';

const types: Record<string,string> = {
  mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime',avi:'video/x-msvideo',mkv:'video/x-matroska',
  wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4',flac:'audio/flac',aac:'audio/aac',ogg:'audio/ogg',opus:'audio/ogg',wma:'audio/x-ms-wma',
  avif:'image/avif',bmp:'image/bmp',gif:'image/gif',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',
};

// Electron's file loader may ignore the Range forwarded by a custom scheme.
export async function streamMedia(req:Request, file:string):Promise<Response> {
  const {size}=await stat(file);
  const range=req.headers.get('range');
  const headers=new Headers({'Accept-Ranges':'bytes','Content-Type':types[extname(file).toLowerCase().slice(1)]??'application/octet-stream',
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  let start=0,end=size-1;
  if(range!==null) {
    const m=/^bytes=(\d*)-(\d*)$/i.exec(range);
    if(m) {
      start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
      if(m[1]&&m[2])end=Math.min(end,Number(m[2]));
    }
    if(!m||start>end||!Number.isSafeInteger(start)){
      headers.set('Content-Range','bytes */'+size);return new Response(null,{status:416,headers});
    }
    headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
  }
  headers.set('Content-Length',String(end-start+1));
  const data=req.method==='HEAD'||!size?null:Readable.toWeb(createReadStream(file,{start,end})) as ReadableStream<Uint8Array<ArrayBuffer>>;
  return new Response(data,{headers,status:range===null?200:206});
}
