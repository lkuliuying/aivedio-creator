import { _electron as electron } from 'playwright-core';
import { mkdir, mkdtemp, stat, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { smokeEnvironment } from './smoke-agents.mjs';
import { exerciseCrew } from './smoke-crew.mjs';
import { exerciseShortcuts, exercisePeek, inspectConflict } from './smoke-keys.mjs';

const target=resolve(process.env.VIDEOCUT_SMOKE_DIR || 'tmp/desktop-check');
await mkdir(target,{recursive:true});
const home=await mkdtemp(join(target,'userdata-'));
const bundled=process.env.VIDEOCUT_PACKAGED;
const executablePath=bundled||process.env.VIDEOCUT_ELECTRON;
const options={executablePath,args:[...(bundled?[]:['.']),'--use-angle=d3d11','--user-data-dir='+home],
  env:await smokeEnvironment(home),timeout:25000};
const app=await electron.launch(options);
app.process().stderr?.on('data',b=>console.error(String(b).slice(0,500)));
try {
  const page=await app.firstWindow({timeout:16000});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message); console.error(e.message)});
  page.on('console',m=>{if(m.type()==='error' && /Content Security Policy|violates the following/i.test(m.text()))errors.push(m.text())});
  page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,500))});
  await page.waitForSelector('#root > *',{timeout:9000});
  await page.waitForTimeout(500);
  const snap=async name=>page.screenshot({path:join(target,name+'.png'),scale:'css'});
  const resize=async(width,height)=>{
    await page.setViewportSize({width,height});
    await page.waitForFunction(([w,h])=>innerWidth===w && innerHeight===h,[width,height],{timeout:4000});
    await page.waitForTimeout(180);
  };
  const verifyDeck=async (shots,duration)=>{
    const measured=await page.locator('.dp-time').evaluate((el,{shots,duration})=>{
      const bar=el.getBoundingClientRect();
      const cells=Array.from(el.querySelectorAll('[data-shot-id]'));
      const cuts=Array.from(el.querySelectorAll('.dp-cut'));
      const errors=shots.flatMap(s=>{
        const cell=cells.find(c=>c.dataset.shotId===s.id).getBoundingClientRect();
        const x=bar.left + bar.width*s.start/duration;
        const cut=cuts.find(c=>+c.dataset.start===s.start);
        return [Math.abs(cell.left-x),Math.abs(cell.right-bar.left-bar.width*s.end/duration),
          ...(s.start ? [Math.abs(cut.getBoundingClientRect().left-x)] : [])];
      });
      const handle=document.querySelector('.dd-split-right');
      return {maxError:Math.max(...errors),width:bar.width,cuts:cuts.length,
        split:Math.abs(+handle.getAttribute('aria-valuenow')-document.querySelector('.dd-rail').getBoundingClientRect().width),
        current:parseFloat(getComputedStyle(document.querySelector('.dp-tc-now')).fontSize)};
    },{shots,duration});
    console.log('deck',measured);
    assert.equal(measured.cuts,shots.length-1);
    assert.ok(measured.maxError<=1 && measured.split<=1 && measured.current>=17);
  };
  await snap('library');
  console.log('library',await page.title(),await page.evaluate(()=>window.studio.list()).then(a=>a.length));
  assert.equal(await page.evaluate(()=>window.studio.list()).then(a=>a.length),0);
  const idea=page.getByRole('textbox',{name:'创作灵感',exact:true});
  const draft='海雾里的邮局。第一封信来自明天。';
  const dialog=page.getByRole('dialog');
  const cancel=async()=>{
    await dialog.getByRole('button',{name:'取消',exact:true}).click();
    await page.locator('dialog[open]').waitFor({state:'detached',timeout:3000});
  };
  assert.ok(await page.getByRole('button',{name:'新建作品',exact:true}).isVisible());
  assert.ok(await idea.evaluate(el=>el instanceof HTMLInputElement),'首页灵感应使用单行输入框');
  await idea.fill(draft);
  await idea.press('Enter');
  await page.getByRole('dialog',{name:'新建作品',exact:true}).waitFor({timeout:3000});
  assert.equal(await dialog.getByLabel('创作灵感（可选）').inputValue(),draft);
  assert.equal(await dialog.getByLabel('作品名称').inputValue(),'海雾里的邮局');
  await cancel();
  assert.equal(await idea.inputValue(),draft,'取消新建应保留首页灵感');
  for(const [entry,tab] of [['选一首歌','歌曲 MV'],['导入旁白','已有旁白'],['改编文章','文章改编'],['导入工程或视频','工程目录']]){
    await page.getByRole('button',{name:entry}).click();
    await dialog.getByRole('button',{name:tab,exact:true,pressed:true}).waitFor({timeout:3000});
    await cancel();
  }
  assert.equal((await page.evaluate(()=>window.studio.list())).length,0,'取消新建或导入不得创建工程');
  const sample=page.getByRole('button',{name:'打开示例工程',exact:true});
  const frames=page.getByRole('group',{name:'预览示例分镜'}).getByRole('button');
  const focused=locator=>locator.evaluate(el=>el===document.activeElement);
  assert.equal(await frames.count(),4);
  await frames.first().hover();
  await frames.first().press('Tab');
  assert.ok(await focused(frames.nth(1)));
  const preview=page.locator('.dd-library article img').first();
  const still=await frames.nth(1).locator('img').getAttribute('src');
  assert.equal(await preview.getAttribute('src'),still,'Tab 聚焦第二镜应预览对应画面');
  await page.mouse.move(0,0);
  assert.equal(await preview.getAttribute('src'),still,'鼠标移出第一镜不应取消键盘正在预览的第二镜');
  await page.keyboard.press('Enter');
  for(let i=0;i<4 && !await focused(sample);i++)await page.keyboard.press('Shift+Tab');
  assert.ok(await focused(sample),'应能从分镜键盘返回打开示例');
  assert.equal(await frames.nth(1).getAttribute('aria-pressed'),'true','焦点经过第一镜不能覆盖已确认的第二镜');
  assert.equal(await preview.getAttribute('src'),still,'焦点离开分镜后应恢复已确认的画面');
  await page.getByRole('button',{name:'返回海报'}).click();
  await frames.nth(1).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.dd-library img')].every(i=>i.complete&&i.naturalWidth>0),null,{timeout:4000});
  assert.equal((await page.evaluate(()=>window.studio.list())).length,0,'选镜预演不得创建工程');
  await page.mouse.move(0,0);
  await page.getByRole('button',{name:'返回海报'}).click();
  if(await sample.isVisible())await sample.click();
  else {console.log((await page.locator('body').innerText()).slice(0,470));throw Error('示例入口未找到')}
  const waiting=page.getByAltText('所选示例静帧');
  await waiting.waitFor({timeout:6000});
  assert.match(await waiting.getAttribute('src'),/shot4-.*\.webp$/);
  await snap('waiting');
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
  const film=p.versions[0];
  assert.equal(film.shots.length,4);
  assert.ok(await page.locator('.dp-wave-track').isVisible());
  assert.equal(await page.locator('.dp-tc-now').textContent(),'00:00:07:11');
  const input=page.locator('.dd-input textarea[aria-label="导演要求"]');
  await page.getByRole('button',{name:'等她转身以后',exact:true}).click({timeout:4000});
  assert.match(await input.inputValue(),/^等她转身以后，灯塔才亮起来/);
  assert.deepEqual((await project()).jobs.map(j=>j.id),p.jobs.map(j=>j.id),'灯塔选择应只填入草稿');
  await input.fill('');
  await input.blur();
  await verifyDeck(film.shots,film.duration);
  const entryTime=await page.locator('.dp-image video').evaluate(v=>v.currentTime);
  await page.keyboard.press('Control+k');
  await page.getByLabel('搜索命令').waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('role')),'option');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('p');
  await page.waitForTimeout(120);
  assert.ok(await page.locator('.dd-rail').isVisible(),'命令面板穿透，收起了右栏');
  assert.equal(await page.locator('.dp-image video').evaluate(v=>v.currentTime),entryTime,'命令面板穿透，改变了帧');
  await page.keyboard.press('Escape');
  const win=await app.browserWindow(page);
  await win.evaluate(w=>w.maximize());
  await page.waitForTimeout(550);
  assert.ok(await win.evaluate(w=>w.isMaximized()));
  await verifyDeck(film.shots,film.duration);
  console.log('maximized',await page.evaluate(()=>[innerWidth,innerHeight]));
  await snap('maximized');
  await win.evaluate(w=>w.unmaximize());
  await page.waitForTimeout(400);
  for(const [id,name] of [['daylight','日光纸白'],['darkroom','深邃暗房'],['studio-slate','暖炭审片台']]){
    await page.keyboard.press('Control+k');
    await page.getByRole('option',{name:new RegExp('切换为'+name)}).click();
    await page.waitForFunction(id=>document.documentElement.dataset.theme===id,id,{timeout:4000});
    await page.locator('.dd-toast').waitFor({state:'hidden',timeout:5000});
    await snap('theme-'+id);
    if(id!=='studio-slate')await inspectConflict(page,snap,id);
  }
  console.log((await page.locator('body').innerText()).slice(0,480));
  const id=p.id;
  await exerciseShortcuts(page,snap);
  await page.getByRole('button',{name:'分镜总览',exact:true}).click();
  await page.waitForTimeout(650);
  await snap('board');
  const initialWindow=await page.evaluate(()=>[innerWidth,innerHeight]);
  await resize(940,590);
  await snap('board-small');
  assert.ok(await page.locator('.dd-shots').evaluate(el=>el.scrollHeight<=el.clientHeight+1),'小窗示例四镜未完整显示');
  await resize(...initialWindow);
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
  for(const [width,height] of [[940,590],[1024,640],[1366,768],[1480,930]]) {
    await resize(width,height);
    await verifyDeck(film.shots,film.duration);
    await verifyMarker();
    const overflow=await page.evaluate(()=>{
      const nodes=document.querySelectorAll('.dd-work,.dd-desk,.dd-top,.dd-views,.dd-panels,.dd-stage,.dp-tools,.dd-compose,.dd-submit,.dd-input');
      if(nodes.length<10)throw Error('缺少工作区节点');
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
  const tile=page.locator('.dd-tile').filter({hasText:p.title}).first();
  await tile.waitFor({timeout:8000});
  await page.waitForTimeout(300);
  await snap('library-return');
  await resize(940,590);
  await snap('library-small');
  await resize(1480,930);
  await tile.click({timeout:8000});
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
  const strip=page.getByRole('group',{name:'预览作品分镜'});
  for(const index of [1,0]){
    await page.locator('.dd-home').click();
    await strip.getByRole('button').nth(index).click();
    await page.getByRole('button',{name:'审看新稿',exact:true}).click();
    await page.waitForFunction(start=>{
      const v=document.querySelector('.dp-image video');
      return v && v.readyState>=2 && v.paused && !v.seeking && Math.abs(v.currentTime-start)<.025;
    },film.shots[index].start,{timeout:8000});
  }
  assert.equal((await project()).selected,p.selected);
  console.log('回访选镜定位到第二镜和首帧，未自动采用新稿');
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

  // Generate a second real cut, then seek back into the first one from a loop on the second.
  await page.evaluate(id=>window.studio.preview(id),id);
  await page.waitForFunction(async id=>{
    const q=(await window.studio.list()).find(p=>p.id===id);
    if(q.jobs.at(-1)?.status==='error')throw Error(q.jobs.at(-1).message);
    return q.versions.length===2;
  },id,{timeout:45000});
  await page.reload();
  await page.getByRole('button',{name:'审看新稿'}).click({timeout:8000});
  const second=(await project()).versions.at(-1);
  const atVersion=async v=>page.waitForFunction(({id,version})=>{
    const video=document.querySelector('.dp-image video');
    return video?.readyState>=2 && !video.seeking && video.currentSrc===window.studio.media(id,version.path);
  },{id,version:v},{timeout:8000});
  await atVersion(second);
  assert.equal((await project()).selected,film.id);
  await page.getByRole('button',{name:'A/B 对照',exact:true}).click();
  await page.locator('.dp-cell.second video').waitFor({state:'attached',timeout:5000});
  await page.waitForTimeout(350);
  await snap('compare');
  await exercisePeek(page);
  await page.getByRole('button',{name:'结束对照'}).click();
  const track=await page.locator('.dp-time').boundingBox();
  const y=track.y+track.height/2;
  await page.keyboard.down('Shift');
  await page.mouse.move(track.x+track.width*.15,y);
  await page.mouse.down();
  await page.mouse.move(track.x+track.width*.42,y,{steps:6});
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.locator('.dp-span').waitFor({timeout:3000});
  await page.locator('.dd-panels').getByRole('button',{name:/批注/}).click();
  await page.locator('.dd-marks').getByText(note,{exact:true}).click();
  await atVersion(film);
  await verifyMarker();
  assert.equal(await page.locator('.dp-span').count(),0,'跨版本定位应清除上一版循环区间');
  console.log('新稿直达、A/B 对照、跨版本批注回跳与循环清除通过');
  const agents=await page.evaluate(()=>window.studio.agents());
  for(const id of ['codex','claude'])assert.equal(agents.find(a=>a.id===id)?.version,'framecraft-smoke-'+id,'未检测到隔离测试替身，禁止调用');
  await exerciseCrew(page,snap);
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
  assert.deepEqual(errors,[],'渲染进程异常或 CSP 阻拦');
}catch(error){
  await app.windows()[0]?.screenshot({path:join(target,'failure.png')}).catch(()=>{});
  throw error;
}finally{
  await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1}).catch(()=>{});
  await app.close();
}
const reopened=await electron.launch(options);
try{
  const page=await reopened.firstWindow();
  await page.waitForSelector('.dd-tile');
  const settings=await page.evaluate(()=>window.studio.settings());
  assert.equal(settings.shortcuts?.mute,'P');
  assert.equal(settings.shortcuts?.sidebar,'M');
  const restored=await page.evaluate(async()=>(await window.studio.list()).find(p=>p.sample==='mist'));
  assert.equal(restored.workMode,'make');
  assert.equal(restored.agentModels?.codex?.model,'smoke-codex');
  assert.equal(restored.agentModels?.codex?.effort,'high');
  assert.equal(restored.agentModels?.claude?.effort,'medium');
  const job=restored.jobs.find(j=>j.crew);
  assert.equal(job?.status,'cancelled');
  await page.locator('.dd-tile').filter({hasText:'雾海来信'}).first().click();
  await page.locator('.dd-rail').waitFor();
  await page.keyboard.press('m');
  await page.locator('.dd-rail').waitFor({state:'hidden',timeout:3000});
  console.log('PASS · 实际重启后键位仍有效，已叫停协作没有重启');
}finally{await reopened.close()}
