// Inserted into the copy of src/scenes/forest.js by render.mjs.
// All times are absolute song seconds. A/B retain the lead-in. C changes who responds first.
function playDuo(F, g, gl, take, { t, alone, dry, walk, reach, sx, gx, gy, gh, shadow }) {
  const { H, S } = F;
  const cue = (a, b) => smooth(a, b, t);
  const hold = (a, b, c, d) => cue(a, b) - cue(c, d);
  const exchange = take === 'b', gift = take === 'c';
  const h = H * (alone ? .439 : .206);
  const shiver = gift ? 1 - cue(161.92, 162.26) : 1 - cue(165.27, 166.22);

  // Ease shoulders down, push off, travel on a parabola, take the weight in the legs.
  // Lower the hand before the hop, so it does not read as a stripe across the hat.
  const off = exchange ? 167.48 : 167.41, land = exchange ? 168.26 : 168.21;
  const settle = gift ? cue(161.92, 162.26) : cue(165.38, 166.22);
  const u = clamp((t - off) / (land - off));
  const flight = gift ? 0 : 4 * u * (1 - u);
  const load = gift ? 0 : hold(off - .24, off - .08, off - .08, off);
  const absorb = gift ? 0 : hold(land, land + .08, land + .08, land + .29);
  const exit = cue(168.68, 169.18);
  const lift = (exchange ? .577 : .42) * flight + .315 * exit;
  const wing = gift ? hold(162.08, 162.39, 164, 164.46) : hold(exchange ? 166.75 : off - .04, off + .09, land, land + .29);
  const wave = gift ? .49 + .49 * Math.cos((t - 162.4) * TAU / .55) : 1;
  const angle = mix(1.06, exchange ? .025 : .76 - .83 * wave, wing + exit);
  const length = mix(.185, .23, wing + exit) + (exchange ? .123 * flight : 0);
  const tip = [mix(.3, .18 + length * Math.cos(angle), settle),
    mix(-.48 - .2 * (1 - shiver), -.37 + length * Math.sin(angle), settle)];
  const tilt = mix(.14, -.12, 1 - shiver) + .19 * load + .15 * absorb + (exchange ? .12 : .08) * flight;
  const scale = 1 - shiver * .13 - .19 * load - .16 * absorb + .04 * Math.sin(u * TAU) * flight;
  const x = sx + shiver * S * Math.sin(t * 49) * 3.5 + (exchange ? h * (.368 * u + .092 * flight) : 0);
  const y = gy - h * lift;
  shadow(x, h * (1 - .23 * lift));
  for (const c of [g, gl]) {
    c.save(); c.translate(x, y); c.rotate(tilt); c.scale(1 / Math.sqrt(scale + shiver * .13), scale);
  }
  storySprite(g, gl, 0, 0, h, { t, face: 1, seed: 4, walk: 0, wave: tip });
  g.restore(); gl.restore();
  if (alone) {
    if (gift && t >= 162.73) sendLeaf(F, g, gl, t, sx, gy - .9 * h, gx);
    return;
  }

  // The free arm answers across the negative space below the wrist holding the stem.
  const nod = exchange ? hold(165.72, 166.19, 166.19, 166.55) : 0;
  const offer = exchange ? hold(166.19, 166.99, 167.88, 168.52) : 0;
  const lookUp = gift ? hold(163.38, 164.23, 164.69, 165.47) : 0;
  const bow = gift ? hold(165.61, 166.19, 166.22, 166.75) : 0;
  const stride = Math.sin(walk * TAU);
  shadow(gx, gh);
  const [palm, hand] = storyGirl(g, gl, gx, gy, gh, {
    t, age: 0, face: -1, view: 'side', walk, hairWind: .24 + .3 * (1 - walk),
    headPitch: .2 + .12 * reach - .17 * dry + .39 * nod - .13 * offer - .79 * lookUp + .27 * bow,
    dressWind: .23,
    run: {
      lean: mix(.1 + reach * .21 - dry * .08 + .09 * nod + .055 * bow, .48, offer),
      stride: .329, plant: smooth(.75, 1, walk), lift: Math.abs(stride) * .024,
    },
    armB: mix(-.5 + .32 * stride, .93, offer), elbow2: .47 - .12 * offer, offerPalm: .42 * offer,
    armF: .28 - .35 * stride + 1.06 * reach + .35 * offer + .095 * (nod + bow), elbow: .34 + .58 * reach - .07 * offer,
  }, { light: [-1, -.4], rimCol: '#C9F5FF', eyes: nod > .87 || bow > .89 ? 'closed' : 'open' });
  const roof = leafRoof(F, t, hand, cue(164.48, 166.03), dry, .16 * offer + .075 * (bow + nod));
  if (exchange && t >= 167.82 && t < 168.33) {
    // A tiny reflected highlight follows the meeting of the two hands, then lifts off.
    const p = (t - 167.82) / .51;
    gl.fillStyle = css(hex('#FFF5AD'), hold(167.82, 167.91, 167.96, 168.33));
    for (let k = -1; k <= 1; ++k) {
      const px = palm[0] - .031 * gh + k * p * .074 * gh;
      const py = palm[1] + .03 * gh - p * gh * (.16 - Math.abs(k) * .058);
      gl.beginPath(); gl.ellipse(px, py, S * 4, S * 8, .48 * k, 0, TAU); gl.fill();
    }
  }
  if (!gift) return roof;

  // A second, hat-shaped leaf unfolds over the girl before she offers hers.
  const smallRoof = sendLeaf(F, g, gl, t, sx, gy - .9 * h, gx - .045 * gh);
  return xx => Math.min(smallRoof(xx), roof?.(xx) ?? H);
}

function sendLeaf(F, g, gl, t, x0, y0, x1) {
  const { H, S } = F;
  const path = smooth(162.95, 164.37, t);
  const size = smooth(163.46, 164.5, t) * (1 - smooth(168.43, 169.1, t));
  const x = mix(x0, x1, path) + H * .12 * Math.sin(path * Math.PI);
  const y = mix(y0, H * .111, 1 - (1 - path) ** 2) - H * .033 * Math.sin(path * Math.PI)
    + S * 8 * Math.sin(t * 4) - .1 * H * smooth(168.33, 169, t);
  const glow = smooth(162.73, 163.09, t) - smooth(164.16, 164.74, t);
  const sp = F.sprites('add');
  sp.push('halo', x, y, .32 * H, .32 * H, 0, [1, .77, .34, .65 * glow]);
  sp.push('dot', x, y, .064 * H, .064 * H, 0, [1, .96, .62, glow]);
  if (!size) return () => H;
  const r = .222 * H * size;
  g.save(); g.translate(x, y); g.scale(r, r);
  const col = g.createLinearGradient(0, -.03, 0, .38);
  col.addColorStop(0, '#F2FA91'); col.addColorStop(.5, '#B7DC78'); col.addColorStop(1, '#6FAA65');
  g.fillStyle = col;
  g.beginPath(); g.moveTo(-1, .46); g.quadraticCurveTo(0, -.46, 1, .46);
  g.quadraticCurveTo(.52, .25, .1, .27); g.lineTo(.02, .22); g.lineTo(-.06, .28);
  g.quadraticCurveTo(-.6, .24, -1, .46); g.fill();
  g.lineWidth = .016; g.strokeStyle = '#679B58'; g.stroke();
  g.beginPath(); g.moveTo(-.065, .02); g.quadraticCurveTo(0, -.14, .14, -.154); g.stroke();
  for (const k of [-2, -1, 0, 1, 2]) {
    g.beginPath(); g.moveTo(-.065, .02); g.quadraticCurveTo(.21 * k, .094, .392 * k, .22 + .026 * k * k); g.stroke();
  }
  g.restore();
  gl.lineWidth = 8 * S * size; gl.strokeStyle = '#FFDE85';
  gl.beginPath(); gl.moveTo(x - r, y + r * .46); gl.quadraticCurveTo(x, y - r * .46, x + r, y + r * .46); gl.stroke();
  return xx => Math.abs(xx - x) < r ? y + .46 * (xx - x) ** 2 / r : H;
}
