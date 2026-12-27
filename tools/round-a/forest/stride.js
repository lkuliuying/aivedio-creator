// R2, first strides after the cut. Carry the shelter skip through to its landing.
// The path is independent of the girl's wrist. Only the little hand reaches for it.
function runTogether(g, eyes, W, H, gx, gy, gh, pose, beat, dawn, shadow) {
  const t = pose.t, h = H * .132;
  const cue = (a, b) => smooth(a, b, t);
  const pulse = (a, b, c, d) => cue(a, b) - cue(c, d);
  const jump = (a, b) => {
    const u = clamp((t - a) / (b - a));
    return 4 * u * (1 - u);
  };
  const skip = jump(168.81, 169.52), meet = jump(169.66, 170.40), bound = jump(170.53, 171.26);
  const offer = pulse(169.39, 169.94, 170.11, 170.46);
  const follow = 1 - cue(170.19, 170.75);
  const low = pulse(169.24, 169.55, 169.64, 169.98) + .68 * pulse(170.12, 170.40, 170.51, 170.77);
  const arm = mix(pose.armF, .22 + .30 * offer, follow);
  const elbow = mix(pose.elbow, .71 - .37 * offer, follow);
  const [, wrist] = storyGirl(g, eyes, gx, gy, gh, {
    ...pose, age:0,
    run:{ ...pose.run, lean:pose.run.lean + .062 * follow + .064 * low },
    headPitch:pose.headPitch + .29 * follow + .105 * low - .09 * offer,
    armF:arm, elbow, palm:follow, wrist:mix(arm + elbow, .82 + .20 * offer, follow),
  }, {light:[1,-.72], rimCol:'#FFD28E'});

  // Separate the two silhouettes before opening the back arm under the brim.
  const reach = pulse(169.81, 169.99, 170.08, 170.24);
  const ahead = cue(170.09, 171.29), join = cue(171.26, 171.44);
  const swing = Math.sin(beat * Math.PI);
  const x = gx + mix(h * (1.64 - .214 * cue(169.27, 169.99)), W * (.179 + .104 * dawn), ahead);
  const lift = .307 * skip + .68 * meet + .58 * bound;
  const y = gy - h * mix(lift, .22 * Math.abs(swing), join);
  const press = pulse(169.49,169.58,169.58,169.73) + pulse(170.36,170.45,170.45,170.60);
  const stretch = 1 - .125 * press + .04 * (meet + bound);
  const backHand = [
    mix(-.27, (wrist[0] + gh * .065 - x) * Math.sqrt(stretch) / h, reach),
    mix(-.28, (wrist[1] + gh * .028 - y) / (h * stretch), reach),
  ];
  // Put the feet ahead of the body on landing and push behind on takeoff.
  const push = land => .15 * (pulse(land-.15, land, land, land+.12)
    - pulse(land, land+.12, land+.12, land+.28));
  const step = push(169.52) + push(170.40);
  const kick = .78 * skip + meet + bound;
  const feet = [-1, 1].map(side => [
    step + side * mix(.10 + .092 * kick, .10 - .05 * swing, join),
    -.01 - (.071 - .034 * side) * kick,
  ]);
  const brim = .14 * press + .109 * meet - .095 * bound;
  const wave = [.30 + .042 * kick, -.48 + .21 * (1 - join) - .13 * kick + .10 * meet];
  shadow(x, gy, h * (.32 - .087 * lift), .40 - .21 * lift);
  for (const ctx of [g, eyes]) {
    ctx.save(); ctx.translate(x,y); ctx.scale(1 / Math.sqrt(stretch), stretch);
  }
  storySprite(g, eyes, 0, 0, h, {
    t, seed:4, face:1, look:-.117 * pulse(169.27,169.86,170.1,170.37),
    walk:Math.asin(swing * join) / TAU, feet, brim, backHand, wave, resting:t >= 170.40 && t < 170.53,
  }, {rimCol:'#FFE4A4'});
  g.restore(); eyes.restore();
}
