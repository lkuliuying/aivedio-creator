// 双击入口的非图形部分。只复用本机正确的试演实例，避免误开另一个工作目录。
import { access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ProjectDetail } from '../../shared/api.ts';

const root = resolve(import.meta.dirname, '../..');
const works = resolve(root,'local/works');
const project = resolve(works,'forest');
const url = 'http://127.0.0.1:8790';
await access(resolve(project, 'studio/rehearsal.json'));
await access(resolve(root, 'web/dist/index.html'));
async function running() {
  const response = await fetch(url+'/api/projects/forest',{signal:AbortSignal.timeout(3000)})
    .catch((error:Error & {cause?:{code?:string}})=>{
      if (error.cause?.code !== 'ECONNREFUSED') throw error;
    });
  if (!response) return false;
  const detail = response.ok && await response.json() as ProjectDetail;
  if (!detail || !detail.config?.rehearsal || resolve(detail.rootDir)!==project) {
    throw Error('8790 端口上运行着其他项目。请先核对已打开的工作台。');
  }
  return true;
}
if (!await running()) {
  const child = spawn(process.execPath,['server/main.ts','--projects-root',works,'--port','8790'],
    {cwd:root,stdio:'ignore',detached:true,windowsHide:true});
  child.unref();
  for (let i=0; i<50; i++) {
    await delay(100);
    if (await running()) break;
    if (child.exitCode!==null || i===49) throw Error('启动失败，请检查 Node 版本、端口和试演目录');
  }
}
console.log(url+'/?trial=forest');
