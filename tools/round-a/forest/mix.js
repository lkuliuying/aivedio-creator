// QA request 2: keep the held pose of A. Reach the marked contact in B on frame 266.
// The girl's free arm opens much later, as the sprite takes its first breath.
function playMix(F, g, gl, take, scene) {
  const { t, sx, gx, gy, gh, shadow, dry } = scene;
  if (t <= 166.89) return playDuo(F, g, gl, 'a', scene);
  const { H, S } = F;
  const cue = (a, b) => smooth(a, b, t);
  const hold = (a, b, c, d) => cue(a, b) - cue(c, d);

  // Use A's take-off, landing and compression. Ease the trajectory into B's
  // hand position through the apex, without shifting rain, light or lyrics.
  const off = 167.41, land = 168.21, h = H * .206;
  const u = mix(clamp((t - off) / (land - off)), clamp((t - 167.48) / (168.26 - 167.48)),
    hold(off, 167.80, 167.97, land));
  const flight = 4 * u * (1 - u);
  const load = hold(off - .24, off - .08, off - .08, off);
  const absorb = hold(land, land + .08, land + .08, land + .29);
  const exit = cue(168.68, 169.18);
  const lift = .577 * flight + .315 * exit;
  const wing = hold(off - .04, off + .09, land, land + .29);
  const angle = mix(1.06, .025, wing) - 1.13 * exit;
  const length = mix(.185, .23, wing + exit) + .123 * flight;
  const wave = [.18 + length * Math.cos(angle), -.37 + length * Math.sin(angle)];
  const tilt = -.12 + .19 * load + .15 * absorb + .12 * flight;
  const scale = 1 - .19 * load - .16 * absorb + .04 * Math.sin(u * TAU) * flight;
  const x = sx + h * (.368 * u + .092 * flight);
  shadow(x, h * (1 - .23 * lift));
  for (const c of [g, gl]) {
    c.save(); c.translate(x, gy - h * lift); c.rotate(tilt); c.scale(1 / Math.sqrt(scale), scale);
  }
  storySprite(g, gl, 0, 0, h, { t, face: 1, seed: 4, walk: 0, wave });
  g.restore(); gl.restore();

  const offer = hold(166.89, 167.72, 167.88, 168.52);
  shadow(gx, gh);
  const [palm, hand] = storyGirl(g, gl, gx, gy, gh, {
    t, age: 0, face: -1, view: 'side', walk: 1, hairWind: .24, dressWind: .23,
    headPitch: .32 - .17 * dry - .13 * offer,
    run: { lean: mix(.31 - dry * .08, .48, offer), stride: .329, plant: 1, lift: 0 },
    armB: mix(-.5, .93, offer), elbow2: .47 - .12 * offer, offerPalm: .42 * offer,
    armF: 1.34 + .35 * offer, elbow: .92 - .07 * offer,
  }, { light: [-1, -.4], rimCol: '#C9F5FF' });
  const roof = leafRoof(F, t, hand, 1, dry, .16 * offer);
  if (t >= 167.82 && t < 168.33) {
    const p = (t - 167.82) / .51;
    gl.fillStyle = css(hex('#FFF5AD'), hold(167.82, 167.91, 167.96, 168.33));
    for (let k = -1; k <= 1; ++k) {
      const px = palm[0] - .031 * gh + k * p * .074 * gh;
      const py = palm[1] + .03 * gh - p * gh * (.16 - Math.abs(k) * .058);
      gl.beginPath(); gl.ellipse(px, py, S * 4, S * 8, .48 * k, 0, TAU); gl.fill();
    }
  }
  return roof;
}
