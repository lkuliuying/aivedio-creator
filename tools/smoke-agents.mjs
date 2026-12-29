import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, delimiter } from 'node:path';

// Use the same Node wrapper lookup as an npm installation. Install only inside
// this run's private directory, never in the app or the user's account.
export async function smokeEnvironment(home) {
  const bin=join(home,'cli');
  for(const [name,file] of [['codex','@openai/codex/bin/codex.js'],['claude','@anthropic-ai/claude-code/cli.js']]) {
    const path=join(bin,'node_modules',file);
    await mkdir(join(path,'..'),{recursive:true});
    if(process.platform==='win32'){
      await writeFile(join(bin,name+'.cmd'),'@exit /b 1');
      await writeFile(path,'('+standin.toString()+')('+JSON.stringify(name)+')');
    }else{
      await writeFile(join(bin,name),'#!/usr/bin/env node\n('+standin.toString()+')('+JSON.stringify(name)+')',{mode:0o700});
    }
  }
  // Startup also probes the third CLI. Keep that lookup out of the user's installation and profile.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(path|appdata|localappdata|userprofile|electron_run_as_node)$/i.test(k)));
  if(process.platform==='win32'){
    env.USERPROFILE=home;
    env.APPDATA=join(home,'AppData','Roaming');
    env.LOCALAPPDATA=join(home,'AppData','Local');
    await mkdir(env.APPDATA,{recursive:true});
    await mkdir(env.LOCALAPPDATA,{recursive:true});
  }
  const path=process.env.PATH.split(delimiter).filter(dir=>!existsSync(join(dir.replace(/^"(.*)"$/, '$1'),
    process.platform==='win32' ? 'agy.exe' : 'agy')));
  return {...env,PATH:[bin,...path].join(delimiter),VIDEOCUT_TEST_HOME:home};
}

function standin(agent) {
  const args=process.argv.slice(2);
  const print=x=>console.log(JSON.stringify(x));
  const quotaFixture=process.env.VIDEOCUT_TEST_QUOTA==='1';
  const local=name=>require('node:path').join(process.env.VIDEOCUT_TEST_HOME,name);
  if(args.includes('--version'))return console.log('framecraft-smoke-'+agent);
  if(args.includes('login'))return console.log('Logged in using ChatGPT');
  if(args.includes('auth'))return print({loggedIn:true,authMethod:'claude.ai',subscriptionType:'pro'});
  if(args.includes('--input-format'))return print({type:'control_response',response:{request_id:'init_1',response:{models:[]}}});
  if(args.includes('app-server')){
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {id,method}=JSON.parse(line);
      if(!id)return;
      if(method!=='account/rateLimits/read')return print({id,result:{data:[]}});
      const result=quotaFixture ? JSON.parse(require('node:fs').readFileSync(local('quota.json'),'utf8'))
        : {rateLimits:{primary:{usedPercent:1}}};
      print({id,result});
    });
    return;
  }
  if(!args.includes('exec')&&!args.includes('--print'))return;
  if(quotaFixture)require('node:fs').appendFileSync(local('invocations.log'),agent+'\n');
  let text='';
  process.stdin.setEncoding('utf8').on('data',d=>{text+=d}).on('end',()=>{
    let reply='收到导演的提问，已保留参考帧。';
    if(text.includes('试验比稿'))reply='本次仅验证接单。';
    if(text.includes('仅评估改动'))reply=JSON.stringify({decision:'revise',reason:'结局发生改变',plan:'让她看见灯光再离开。'});
    if(text.includes('试验分歧')&&!text.includes('仅讨论，等待导演确认')){
      if(text.includes('这是导演对同一次交办的插话'))reply=JSON.stringify({action:'answer',summary:'错过亮灯能让观众比她多知道一件事。'});
      else if(text.includes('你是本作品主创'))reply=JSON.stringify({
        summary:'关于她何时离开，剧组有两种意见。',
        picture:{agent:'claude',instruction:'按导演的决定调整结尾'},
        decision:{question:'女孩离开前要看见灯光吗？',options:['她看见灯光再走，带着安慰离开','她走后灯才亮，留下遗憾'],recommendation:'建议后者，让观众看见她错过的回信。'},
      });
      else {
        if(agent==='codex'){
          const fs=require('node:fs');
          const file=require('node:path').join(process.env.VIDEOCUT_TEST_HOME,'retried');
          if(fs.existsSync(file)){setTimeout(()=>process.exit(1),35000);return}
          fs.writeFileSync(file,'1');
        }
        process.exitCode=1;return;
      }
    }
    if(agent==='codex'){
      print({type:'item.completed',item:{type:'agent_message',text:reply}});
      print({type:'turn.completed'});
    }else print({type:'result',subtype:'success',result:reply});
  });
}
