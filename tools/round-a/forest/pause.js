// A · 雨小了。接在手放下的那一帧，保留 A 的起跳、落地和切镜时间。
function playQuiet(F, g, gl, take, { t, dry, walk, reach, sx, gx, gy, gh, shadow }) {
  const cue = (a, b) => smooth(a, b, t);
  const hold = (a, b, c, d) => cue(a, b) - cue(c, d);
  const sigh = hold(166.22, 166.39, 166.43, 166.68);
  const gaze = hold(166.43, 166.76, 167.16, 167.35);
  const h = F.H * .206;
  const off = 167.41, land = 168.21;
  const load = hold(off - .24, off - .08, off - .08, off);
  const cushion = hold(land, land + .08, land + .08, land + .29);
  const u = clamp((t - off) / (land - off));
  const flight = 4 * u * (1 - u);

  // A second, smaller skip begins on the pickup into the running shot.
  const push = hold(168.58, 168.71, 168.71, 168.81);
  const skip = clamp((t - 168.81) / .67);
  const arc = 4 * skip * (1 - skip);
  const lift = .42 * flight + .307 * arc;
  const x = sx + h * (.177 * u + .66 * skip);
  const y = gy - lift * h;
  const squeeze = .165 * load + .13 * cushion + .084 * push;
  const scale = 1 - .071 * sigh + .044 * gaze - squeeze + .045 * flight * Math.sin(u * TAU);
  const tilt = -.12 + .158 * sigh - .172 * gaze + .118 * load + .14 * cushion + .17 * flight + .194 * arc;
  // The leaf catches up a few frames after the body. Let its tip settle before the hold.
  const brim = .13 * hold(166.28,166.45,166.46,166.69)
    - .087 * hold(166.59,166.81,166.82,167.10)
    + .108 * hold(167.26,167.4,167.42,167.60)
    - .081 * hold(167.56,167.77,167.83,168.07)
    + .089 * hold(168.13,168.33,168.34,168.55);
  const arm = hold(167.32,167.64,167.91,168.30) + cue(168.68,169.10);
  const angle = 1.06 + .18 * sigh - .23 * gaze - .855 * arm;
  const length = .185 + .022 * arm;
  const wave = [.18 + length * Math.cos(angle), -.37 + length * Math.sin(angle)];
  // Inverse of the torso transform. Keep both soles on the path as the body tilts.
  const plant = hold(166.22,166.36,off,off+.095) + hold(land-.095,land,168.81,168.90);
  const step = .12 * flight - .14 * arc;
  const feet = [-.1, .1].map(dx => {
    const c = Math.cos(tilt), s = Math.sin(tilt);
    return [
      mix(dx * (1 - .5 * Math.sin(step * TAU)), (c * dx - s * .01) * Math.sqrt(scale), plant),
      mix(-.01, (-s * dx - c * .01) / scale, plant),
    ];
  });
  shadow(x, h * (1 - .265 * lift));
  for (const c of [g, gl]) {
    c.save(); c.translate(x, y); c.rotate(tilt); c.scale(1 / Math.sqrt(scale), scale);
  }
  storySprite(g, gl, 0, 0, h, {
    t, face:1, seed:4, walk:step, feet, wave, brim, look:.026 * gaze,
    resting:t >= 166.30 && t < 166.50,
  });
  g.restore(); gl.restore();

  // The girl waits. Only her eyes and neck respond, so the stem stays in her hand.
  const soften = hold(166.71,166.96,167.01,167.31);
  const follow = .15 * flight + .098 * arc;
  const stride = Math.sin(walk * TAU);
  shadow(gx, gh);
  const [, hand] = storyGirl(g, gl, gx, gy, gh, {
    t, age:0, face:-1, view:'side', walk, hairWind:.24, dressWind:.23,
    headPitch:.2 + .12 * reach - .17 * dry + .109 * soften - follow,
    run:{lean:.1 + .21 * reach - .08 * dry, stride:.329, plant:1, lift:Math.abs(stride) * .024},
    armB:-.5 + .32 * stride, elbow2:.47, armF:.28 - .35 * stride + 1.06 * reach, elbow:.34 + .58 * reach,
  }, {light:[-1,-.4], rimCol:'#C9F5FF', eyes:t >= 166.84 && t < 166.99 ? 'closed' : 'open'});
  return leafRoof(F, t, hand, 1, dry, .104 * hold(166.22,166.78,167.74,168.5));
}
