import { _electron as electron } from 'playwright-core';
import { mkdir, mkdtemp, stat, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';

const target=resolve(process.env.VIDEOCUT_SMOKE_DIR || 'tmp/desktop-check');
await mkdir(target,{recursive:true});
const home=await mkdtemp(join(target,'userdata-'));
const bundled=process.env.VIDEOCUT_PACKAGED;
const executablePath=bundled||process.env.VIDEOCUT_ELECTRON;
const app=await electron.launch({executablePath,args:[...(bundled?[]:['.']),'--user-data-dir='+home],
  env:{...process.env,VIDEOCUT_TEST_HOME:home},timeout:25000});
app.process().stderr?.on('data',b=>console.error(String(b).slice(0,500)));
try {
  const page=await app.firstWindow({timeout:16000});
  page.on('pageerror',e=>console.error(e.message));
  page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,500))});
  await page.waitForSelector('#root > *',{timeout:9000});
  await page.waitForTimeout(500);
  const snap=async name=>page.screenshot({path:join(target,name+'.png')});
  await snap('library');
  console.log('library',await page.title(),await page.evaluate(()=>window.studio.list()).then(a=>a.length));
  assert.equal(await page.evaluate(()=>window.studio.list()).then(a=>a.length),0);
  const sample=page.getByText(/打开示例|体验示例|试用示例|体验样片|示例作品/).first();
  if(await sample.isVisible())await sample.click();
  else {console.log((await page.locator('body').innerText()).slice(0,470));throw Error('示例入口未找到')}
  const project=async()=>page.evaluate(async()=>(await window.studio.list())[0]);
  for(let n=0;n<90;n++){
    await page.waitForTimeout(500);
    const p=await project();
    if(p?.versions.length)break;
    if(p?.jobs[0]?.status==='error')throw Error(p.jobs[0].message);
  }
  const p=await project();
  assert.ok(p.versions.length);
  console.log('film',p.versions.map(v=>[v.label,v.width,v.height,v.duration]));
  await page.waitForTimeout(1100);
  await snap('workspace');
  console.log((await page.locator('body').innerText()).slice(0,480));
  const id=p.id;
  await page.getByRole('button',{name:'分镜总览',exact:true}).click();
  await page.waitForTimeout(650);
  await snap('board');
  await page.getByRole('button',{name:'沉浸放映',exact:true}).click();
  await page.waitForTimeout(350);
  await snap('cinema');
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'画面与对话',exact:true}).click();
  // Exercise the real pointer handlers on the built-in sample, not an injected mark.
  const note='灯塔晚半秒亮起，保留原来的风声。';
  const frame=page.locator('.dp-image video');
  await frame.waitFor({state:'visible',timeout:10000});
  const bar=await page.locator('.dp-time').boundingBox();
  assert.ok(bar);
  await page.mouse.click(bar.x+bar.width*.73,bar.y+bar.height/2);
  const ready=async()=>page.waitForFunction(()=>{
    const v=document.querySelector('.dp-image video');
    return v && v.readyState>=2 && v.paused && !v.seeking && v.currentTime>1;
  },undefined,{timeout:8000});
  await ready();
  const at=await frame.evaluate(v=>v.currentTime);
  const box=await page.locator('.dp-image').boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x+.14*box.width,box.y+.16*box.height);
  await page.mouse.down();
  await page.mouse.move(box.x+.34*box.width,box.y+.62*box.height,{steps:10});
  await page.mouse.up();
  // Cinema hides the composer from the accessibility tree without unmounting it.
  const input=page.locator('.dd-input textarea[aria-label="导演要求"]');
  await input.fill(note);
  const verifyMarker=async()=>{
    const marker=page.locator('.dp-rect');
    await marker.waitFor({state:'visible',timeout:3000});
    const rect=await marker.evaluate(el=>{
      const area=el.parentElement.getBoundingClientRect(), b=el.getBoundingClientRect();
      return [(b.x-area.x)/area.width,(b.y-area.y)/area.height,b.width/area.width,b.height/area.height];
    });
    [.14,.16,.20,.46].forEach((expected,i)=>assert.ok(Math.abs(rect[i]-expected)<.012,'框选位置有偏移 '+rect));
    assert.ok(Math.abs(await frame.evaluate(v=>v.currentTime)-at)<.025,'切换后播放位置改变');
  };
  const original=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  for(const [width,height] of [[1024,640],[1366,768]]) {
    await page.setViewportSize({width,height});
    await page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,[width,height],{timeout:4000});
    await verifyMarker();
    const overflow=await page.evaluate(()=>{
      const nodes=document.querySelectorAll('.dd-work,.dd-desk,.dd-top,.dd-views,.dd-panels,.dd-stage,.dp-tools,.dd-compose,.dd-submit,.dd-input');
      return [...nodes].filter(el=>{
        const b=el.getBoundingClientRect();
        return b.left<-.5||b.right>innerWidth+.5||b.top<-.5||b.bottom>innerHeight+.5||
          el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1;
      }).map(el=>el.className);
    });
    assert.deepEqual(overflow,[],width+'×'+height+' 工作区溢出 '+overflow);
    await page.screenshot({path:join(target,'workspace-'+width+'x'+height+'.png'),scale:'css'});
  }
  await page.setViewportSize(original);
  for(const name of ['分镜总览','沉浸放映','画面与对话']){
    await page.getByRole('button',{name,exact:true}).click();
    await verifyMarker();
    assert.equal(await input.inputValue(),note);
  }
  await page.getByRole('button',{name:'保存批注',exact:true}).click();
  await page.locator('.dd-marks').getByText(note,{exact:true}).waitFor({timeout:5000});
  const saved=await project();
  assert.equal(saved.marks.length,p.marks.length+1);
  assert.equal(saved.marks.at(-1).text,note);
  assert.ok(Math.abs(saved.marks.at(-1).time-at)<.025);
  assert.equal(saved.marks.at(-1).versionId,p.versions[0].id);
  assert.ok(saved.jobs.every(j=>!j.agent),'只保存批注不应创建 Agent 任务');
  await page.reload();
  await page.locator('.dd-tile').filter({hasText:p.title}).first().click({timeout:8000});
  await ready();
  assert.ok(Math.abs(await frame.evaluate(v=>v.currentTime)-at)<.025,'重载未恢复播放进度');
  await page.locator('.dd-marks').getByText(note,{exact:true}).click({timeout:5000});
  await verifyMarker();
  const reopened=await project();
  assert.equal(reopened.id,id);
  assert.deepEqual(reopened.marks,saved.marks);
  assert.equal(reopened.brief,p.brief);
  assert.equal(reopened.selected,p.selected,'审片不应自动采用');
  await snap('annotation-reopened');
  console.log('框选与中文批注、三视图、草稿重载、小窗布局通过',at,saved.marks.at(-1).rect);
  const result=await page.evaluate(async p=>{
    const target=window.studio.media(p.id,p.versions[0].path);
    const res=await fetch(target,{headers:{Range:'bytes=0-2047'}});
    const v=document.createElement('video');v.muted=true;v.src=target;v.currentTime=1;
    await new Promise((ok,no)=>{v.onseeked=ok;v.onerror=()=>no(Error('无法解码影片'));setTimeout(()=>no(Error('定位超时')),6000)});
    return {width:v.videoWidth,duration:v.duration,status:res.status};
  },p);
  console.log('playback',result);assert.equal(result.width,1280);assert.equal(result.status,206);
  await page.evaluate(async p=>window.studio.patch(p.id,{selected:p.versions[0].id,position:2.5}),p);
  const out=join(home,'desktop-test.mp4');
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({filePath:file,canceled:false})},out);
  await page.evaluate(id=>window.studio.exportFilm(id,{width:640,height:360,fps:24}),id);
  // Exercise the actual window close event with a live task.
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('videocut:')).close());
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible())),false);
  for(let n=0;n<75;n++) {
    await page.waitForTimeout(400);
    const j=(await project()).jobs.find(j=>j.type==='export');
    if(j?.status==='error')throw Error(j.message);
    if(j?.status==='done')break;
  }
  assert.ok((await stat(out)).size>3000);
  await app.evaluate(({app})=>{app.emit('second-instance',{},[],process.cwd(),{})});
  await page.waitForTimeout(300);
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible())),true);
  console.log('exported',out);
  if(!bundled) {
    console.log(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,width,height,duration','-of','compact',out],{encoding:'utf8',windowsHide:true}));
    await copyFile(out,join(target,'example.mp4'));
  }
  await page.evaluate(id=>window.studio.legacy(id),id);
  const review=app.windows().find(p=>p.url().startsWith('http://127.'));
  assert.ok(review);
  await review.waitForTimeout(1400);
  await review.screenshot({path:join(target,'legacy.png')});
  console.log('legacy',(await review.locator('body').innerText()).slice(0,80));
  await review.close();
  const mixed=await page.evaluate(id=>window.studio.sound(id,{kind:'effect',text:'敲击',duration:1.6}),id);
  assert.equal(mixed.tracks.at(-1).kind,'effect');
  console.log('新增本地音效轨',mixed.tracks.length);
  if(process.env.VIDEOCUT_MUSIC_TEST) {
    for(const [kind,title,brief,scene] of [
      ['article','月亮','风起了。窗台上的纸船飘进月色，越过鳞次栉比的屋顶。','paper-boat'],
      ['music','风筝','纸鸢在河畔升空，最后停在暖色霞光中。','kite']
    ]) {
      const pick=async file=>app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({filePaths:[file],canceled:false})},file);
      if(kind==='music')await pick(resolve(process.env.VIDEOCUT_MUSIC_TEST));
      const work=await page.evaluate(async input=>{
        const file=input.kind==='music'?await window.studio.pick('audio'):undefined;
        return window.studio.create({...input,file});
      },{kind,title,brief});
      await pick(resolve('fixtures/director/'+scene+'.json'));
      await page.evaluate(id=>window.studio.receive(id),work.id);
      const wait=async()=>{
        for(let n=0;n<100;n++){
          await page.waitForTimeout(300);
          const p=await page.evaluate(async id=>(await window.studio.list()).find(p=>p.id===id),work.id);
          const j=p.jobs.at(-1);
          if(j.status==='error')throw new Error(j.message);
          if(j.status==='done')return p;
        }
        throw Error('制作超时');
      };
      const q=await wait();
      await page.evaluate(p=>window.studio.patch(p.id,{selected:p.versions[0].id,shots:p.versions[0].shots}),q);
      const file=join(home,kind+'.mp4');
      await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({filePath:file,canceled:false})},file);
      await page.evaluate(id=>window.studio.exportFilm(id),work.id);
      await wait();
      const streams=execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,width,height,duration','-of','compact',file],{encoding:'utf8',windowsHide:true});
      console.log(kind,streams);assert.match(streams,/codec_type=audio/);
      await copyFile(file,join(target,kind+'.mp4'));
    }
  }
  console.log('PASS');
}finally{await app.close()}
