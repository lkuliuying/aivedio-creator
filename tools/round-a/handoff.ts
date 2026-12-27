// 已打开的 Agent 会话可能只缓存了旧版五个工具。通过同一个 stdio MCP 入口接手，无需重配客户端。
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { validSegment } from '../../server/paths.ts';

const {positionals:[project],values} = parseArgs({allowPositionals:true, options:{
  port:{type:'string',default:'8790'},file:{type:'string'},parent:{type:'string'},
  request:{type:'string'},label:{type:'string'},note:{type:'string'},
}});
if (!project || !validSegment(project) || !/^\d+$/.test(values.port)) throw Error('请提供作品目录名和本机端口');
const root = resolve(import.meta.dirname,'../..');
const child = spawn(process.execPath,[join(root,'server/mcp.ts'),'--actor','ai:codex','--url','http://127.0.0.1:'+values.port],
  {windowsHide:true,stdio:['pipe','pipe','inherit']});
const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
let serial = 0;
async function rpc(method:string,params:object) {
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++serial,method,params})+'\n');
  const line = await lines.next();
  if (line.done) throw Error('MCP 已断开');
  const {error,result} = JSON.parse(line.value);
  if (error || result.isError) throw Error(error?.message ?? result.content[0].text);
  return result;
}
try {
  await rpc('initialize',{protocolVersion:'2025-11-25',clientInfo:{name:'trial-handoff',version:'1'}});
  const {tools} = await rpc('tools/list',{});
  const name = values.file ? 'studio_deliver_take' : 'studio_get_rehearsal';
  if (!tools.some((t:{name:string})=>t.name===name)) throw Error('请检查工作台 MCP 版本');
  const {port,request,...input}=values;
  const {content} = await rpc('tools/call',{name,arguments:values.file ? {...input,project,request:Number(request)} : {project}});
  const out = join(root,'tmp/round-a/handoff',port+'-'+project);
  await mkdir(out,{recursive:true});
  if (content[1]) {
    const sheet = join(out,'frames.jpg');
    await writeFile(sheet,Buffer.from(content[1].data,'base64'));
    for (const [index, picture] of content.slice(2).entries()) {
      await writeFile(join(out,'related-'+(index+1)+'.jpg'),Buffer.from(picture.data,'base64'));
    }
    await writeFile(join(out,'context.json'),content[0].text);
    console.log(sheet);
  }
  console.log(content[0].text);
} finally {
  child.stdin.end();
}
