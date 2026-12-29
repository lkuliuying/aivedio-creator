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
  await page.evaluate(() => document.addEventListener('securitypolicyviolation',
    e => window.reportCsp(e.violatedDirective, e.blockedURI)));
  report.runtime = await app.evaluate(({app}) => ({
    userData: app.getPath('userData'), angle: app.commandLine.getSwitchValue('use-angle'),
  }));
  assert.equal(report.runtime.userData, home);
  assert.equal(report.runtime.angle, 'd3d11');
  const index = await readFile('web/dist/index.html', 'utf8');
  const win = await app.browserWindow(page);
  async function capture(name, theme, width, height) {
    if (width) await page.setViewportSize({width, height});
    else await win.evaluate(w => w.maximize());
    await page.waitForFunction(([id,w,h]) => document.documentElement.dataset.theme === id &&
      (!w || innerWidth === w && innerHeight === h), [theme,width,height]);
    await page.mouse.move(8, 48);
    await page.waitForTimeout(width ? 250 : 550);
    const frame = await page.getByRole('dialog').evaluate(dialog => {
      const overflow = [];
      const bounds = el => {
        const {x,y,width,height} = el.getBoundingClientRect();
        return {x,y,width,height};
      };
      const box = bounds(dialog);
      const outside = (a,b) => a.x < b.x-1 || a.y < b.y-1 ||
        a.x+a.width > b.x+b.width+1 || a.y+a.height > b.y+b.height+1;
      if (outside(box, {x:0, y:0, width:innerWidth, height:innerHeight})) overflow.push('window');
      for (const el of [dialog, ...dialog.querySelectorAll('form,fieldset,nav,button,footer,textarea,input,div')]) {
        if (!el.clientWidth) continue;
        if (outside(bounds(el),box) || el.scrollWidth > el.clientWidth+1 || el.scrollHeight > el.clientHeight+1)
          overflow.push(el.className || el.tagName);
      }
      const area = dialog.querySelector('fieldset textarea')?.parentElement;
      const cards = area ? [...area.children].slice(0,2).map(el => {
        const icon = bounds(el.querySelector('svg'));
        return {iconCenter:icon.x+icon.width/2, textLeft:bounds(el.querySelector('b')).x, height:bounds(el).height,
          fontSizes:['b','small'].map(tag=>getComputedStyle(el.querySelector(tag)).fontSize)};
      }) : [];
      return {width:innerWidth, height:innerHeight, theme:document.documentElement.dataset.theme,
        box, cards, footer:bounds(dialog.querySelector('footer')), overflow,
        entry:document.querySelector('script[type="module"]').getAttribute('src'),
        styles:[...document.styleSheets].map(sheet=>sheet.href).filter(Boolean)};
    });
    report.screenshots.push({name,...frame});
    await page.screenshot({path:join(width ? target : home, name+'.png'), scale:'css'});
    assert.ok(index.includes('src="'+frame.entry+'"'), '窗口加载的入口与本次构建不一致');
    assert.deepEqual(frame.overflow, [], name + ' 布局溢出 ' + frame.overflow);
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
