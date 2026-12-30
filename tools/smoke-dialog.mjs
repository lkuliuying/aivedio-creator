import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Measure the live Chromium layout alongside each screenshot (including a real maximized window).
export async function inspectDialogs(app, page, target, home) {
  const report = { console: [], pageErrors: [], csp: [], httpErrors: [], screenshots: [] };
  page.on('pageerror', e => report.pageErrors.push(e.message));
  page.on('console', m => {
    if (['error','warning'].includes(m.type())) report.console.push({type:m.type(), text:m.text()});
    if (/Content Security Policy|violates the following/i.test(m.text())) report.csp.push(m.text());
  });
  page.on('response', r => { if (r.status() >= 400) report.httpErrors.push([r.status(), r.url()]); });
  await page.exposeFunction('reportCsp', (directive, uri) => report.csp.push({directive, uri}));
  const listenForCsp = () => document.addEventListener('securitypolicyviolation',
    e => window.reportCsp(e.violatedDirective, e.blockedURI));
  await page.addInitScript(listenForCsp);
  await page.evaluate(listenForCsp);
  report.runtime = await app.evaluate(({app}) => ({
    userData: app.getPath('userData'), angle: app.commandLine.getSwitchValue('use-angle'),
  }));
  assert.equal(report.runtime.userData, home);
  assert.equal(report.runtime.angle, 'd3d11');
  const index = await readFile('web/dist/index.html', 'utf8');
  const win = await app.browserWindow(page);
  async function capture(name, theme, width, height, surface = 'dialog') {
    if (width) await page.setViewportSize({width, height});
    else await win.evaluate(w => w.maximize());
    await page.waitForFunction(([id,w,h]) => document.documentElement.dataset.theme === id &&
      (!w || innerWidth === w && innerHeight === h), [theme,width,height]);
    // Moving off a submenu trigger dismisses its hover popup.
    if (surface !== 'menu') await page.mouse.move(8, 48);
    await page.waitForTimeout(width ? 250 : 550);
    if (surface !== 'dialog') await page.locator(surface === 'workspace' ? '.dd-work' : '.dd-library').waitFor();
    const root = surface === 'dialog' ? page.getByRole('dialog') : page.locator('html');
    const frame = await root.evaluate((root, surface) => {
      const overflow = [];
      const bounds = el => {
        const {x,y,width,height} = el.getBoundingClientRect();
        return {x,y,width,height};
      };
      const box = bounds(root);
      const outside = (a,b) => a.x < b.x-1 || a.y < b.y-1 ||
        a.x+a.width > b.x+b.width+1 || a.y+a.height > b.y+b.height+1;
      if (outside(box, {x:0, y:0, width:innerWidth, height:innerHeight})) overflow.push('window');
      const selector = surface === 'dialog'
        ? 'form,fieldset,nav,button,footer,textarea,input,select,div,li,.dd-path'
        : '.dd-top,.dd-library,.dd-work,.dd-desk,.dd-rail,.dd-tile,aside[aria-label="作品导航"],' +
          'aside[aria-label="作品导航"] section,[aria-label="按分类筛选作品"],[aria-label="筛选结果"],[role="menu"],[role="menuitem"]';
      for (const el of [root, ...root.querySelectorAll(selector)]) {
        if (!el.clientWidth) continue;
        if (outside(bounds(el),box) || el.scrollWidth > el.clientWidth+1 || el.scrollHeight > el.clientHeight+1)
          overflow.push(el.className || el.tagName);
      }
      // Only the music form has a pair of song and lyric cards above the editor.
      const music = surface === 'dialog' && root.querySelector('fieldset nav button[aria-pressed="true"]')?.textContent === '歌曲 MV';
      const area = music && root.querySelector('fieldset textarea').parentElement;
      const cards = area ? [...area.children].slice(0,2).map(el => {
        const icon = bounds(el.querySelector('svg'));
        return {iconCenter:icon.x+icon.width/2, textLeft:bounds(el.querySelector('b')).x, height:bounds(el).height,
          fontSizes:['b','small'].map(tag=>getComputedStyle(el.querySelector(tag)).fontSize)};
      }) : [];
      const footer = root.querySelector('footer');
      return {width:innerWidth, height:innerHeight, theme:document.documentElement.dataset.theme,
        box, cards, footer:footer && bounds(footer), overflow,
        menus:[...root.querySelectorAll('[role="menu"]')].map(bounds),
        entry:document.querySelector('script[type="module"]').getAttribute('src'),
        styles:[...document.styleSheets].map(sheet=>sheet.href).filter(Boolean)};
    }, surface);
    report.screenshots.push({name,...frame});
    await page.screenshot({path:join(width || surface !== 'dialog' ? target : home, name+'.png'), scale:'css'});
    assert.ok(index.includes('src="'+frame.entry+'"'), '窗口加载的入口与本次构建不一致');
    assert.deepEqual(frame.overflow, [], name + ' 布局溢出 ' + frame.overflow);
    if (surface === 'dialog') assert.ok(frame.footer, name + ' 缺少弹窗操作区');
    if (surface === 'menu') assert.equal(frame.menus.length, 2, name + ' 级联菜单未展开');
    if (frame.cards.length) {
      const [song, lyrics] = frame.cards;
      assert.equal(lyrics.iconCenter, song.iconCenter);
      assert.equal(lyrics.textLeft, song.textLeft);
      assert.deepEqual(lyrics.fontSizes, ['13px','12px']);
      assert.equal(lyrics.height, 52);
      assert.equal(song.height, 72);
    }
    if (!width) {
      assert.ok(await win.evaluate(w => w.isMaximized()));
      await win.evaluate(w => w.unmaximize());
      await page.waitForTimeout(400);
    }
  }
  return {
    capture,
    save: () => writeFile(join(target, 'diagnostics.json'), JSON.stringify(report, null, 2)),
    check() {
      assert.deepEqual(report.console.filter(m => m.type === 'error'), []);
      for (const key of ['pageErrors','csp','httpErrors']) assert.deepEqual(report[key], []);
    },
  };
}
