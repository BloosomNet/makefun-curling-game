// Granite & Glass — an original top-down curling game.
// You skip the Ember rink against the Frost AI over four ends, eight stones
// a side per end. Aim with the mouse, set weight and curl, release, then
// sweep to stretch the stone and hold its line. Closest stones to the
// button score; the hammer (last stone) changes hands after a scored end.
import { SoundBank } from './audio.js';

const W = 1280, H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const sound = new SoundBank();

// --- Sheet geometry (logical pixels, canvas scales to the window) ---
const SHEET = { x: 268, y: 58, w: 988, h: 604 };
const CENTRE_Y = SHEET.y + SHEET.h / 2;
const HACK_X = 336;
const HOUSE = { x: 1082, y: CENTRE_Y, r: 118 };
const STONE_R = 17;
const HOG_X = 528;
const BACK_X = HOUSE.x + 146;
const FRICTION = 47;          // px/s^2 stone deceleration on clean ice
const SWEEP_FRICTION = 29;    // sweeping polishes the pebble: less drag
const CURL_ACCEL = 30;        // lateral px/s^2 at full rotation
const STONES_PER_END = 8;
const TOTAL_ENDS = 4;

const TEAMS = [
  { name: 'Ember', short: 'YOU', main: '#e4572e', dark: '#9c3517', light: '#ffb59d', handle: '#c73e1d' },
  { name: 'Frost', short: 'CPU', main: '#2e7fc2', dark: '#17517f', light: '#a9d6f5', handle: '#1d639e' },
];

// Deterministic RNG so ?shot= scenes and replays are stable.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
const rng = mulberry32(Number(params.get('seed') || 7));

// --- Game state ---
const G = {
  mode: 'title',        // title | aim | sliding | aiThink | endScore | gameOver
  paused: false,
  help: false,
  end: 1,
  hammer: 0,            // team holding last stone this end (0 = you)
  turn: 1,              // team to throw; non-hammer throws first
  thrown: [0, 0],       // stones thrown this end per team
  stones: [],           // {x,y,vx,vy,team,spin,angle,moving,out}
  score: [0, 0],
  endScores: [],        // per end [ember, frost]
  aimAngle: 0,
  power: 0.42,          // 0..1 weight
  curl: 0.45,           // -1..1 rotation (sign = curl direction)
  sweeping: false,
  brushTrail: [],       // {x,y,life,side}
  particles: [],
  banner: '',
  bannerSub: '',
  bannerUntil: 0,
  message: 'Welcome to the rink.',
  lastShot: '',
  aiTimer: 0,
  aiPlan: null,
  shotClock: 0,
  mouse: { x: HOUSE.x, y: CENTRE_Y, down: false },
  winner: -1,
  demo: false,
};

function say(text) { statusEl.textContent = text; }
function banner(title, sub = '', seconds = 2.6) {
  G.banner = title; G.bannerSub = sub;
  G.bannerUntil = performance.now() / 1000 + seconds;
}

function newGame() {
  G.end = 1; G.hammer = 0; G.score = [0, 0]; G.endScores = [];
  G.winner = -1; G.demo = false;
  startEnd();
  G.mode = 'aim';
  banner('End 1 — you hold the hammer', 'Frost throws first. Closest to the button scores.');
  say('New game. End 1, you hold the hammer.');
}

function startEnd() {
  G.stones = [];
  G.thrown = [0, 0];
  G.brushTrail = [];
  G.particles = [];
  G.turn = 1 - G.hammer;
  G.lastShot = '';
  resetAim();
  G.message = G.turn === 0 ? 'Your stone. Aim, set weight, release.' : 'Frost to throw…';
  if (G.turn === 1 && G.mode !== 'title') { G.mode = 'aiThink'; G.aiTimer = 1.1; }
}

function resetAim() {
  G.aimAngle = Math.atan2(HOUSE.y - CENTRE_Y, HOUSE.x - HACK_X);
  G.power = powerForDistance(HOUSE.x - HACK_X);
  G.curl = 0.45;
}

// Weight (0..1) whose stone just stops after travelling `dist` px.
function powerForDistance(dist) {
  const speed = Math.sqrt(2 * FRICTION * Math.max(40, dist));
  return clamp((speed - 150) / 340, 0.05, 1);
}
function speedForPower(p) { return 150 + p * 340; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function dist2(a, b) { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; }

// --- Throwing ---
function releaseStone(team, angle, power, curl) {
  const speed = speedForPower(power);
  const stone = {
    x: HACK_X, y: CENTRE_Y,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    team, spin: curl, angle: rng() * Math.PI * 2,
    moving: true, out: false, swept: 0,
  };
  G.stones.push(stone);
  G.thrown[team]++;
  G.mode = 'sliding';
  G.shotClock = 0;
  sound.release();
  return stone;
}

function playerThrow() {
  if (G.mode !== 'aim' || G.turn !== 0 || G.paused || G.help) return;
  releaseStone(0, G.aimAngle, G.power, G.curl);
  G.message = 'Stone away! Hold mouse / SPACE and sweep to stretch it.';
  say('Stone released. Sweep to guide it.');
}

// Shot presets: sensible starting weight/line the player can then adjust.
function applyPreset(kind) {
  if (G.mode !== 'aim' || G.turn !== 0) return;
  const shot = shotStone();
  if (kind === 'draw') {
    resetAim(); G.message = 'Draw weight: settle on the button.';
  } else if (kind === 'guard') {
    G.aimAngle = Math.atan2(CENTRE_Y - 64 - CENTRE_Y, 880 - HACK_X);
    G.power = powerForDistance(880 - HACK_X);
    G.curl = 0.3; G.message = 'Guard weight: park it in front of the house.';
  } else if (kind === 'takeout' && shot) {
    G.aimAngle = Math.atan2(shot.y - CENTRE_Y, shot.x - HACK_X);
    G.power = clamp(powerForDistance(shot.x - HACK_X) + 0.24, 0, 1);
    G.curl = 0.12; G.message = 'Takeout weight: clear the shot stone.';
  } else if (kind === 'freeze' && shot) {
    G.aimAngle = Math.atan2(shot.y - CENTRE_Y, shot.x - STONE_R * 2 - HACK_X);
    G.power = powerForDistance(shot.x - STONE_R * 2 - HACK_X);
    G.curl = 0.35; G.message = 'Freeze: snuggle up against the shot stone.';
  }
}

// Closest in-house stone (the "shot stone"), or null.
function shotStone() {
  let best = null, bestD = Infinity;
  for (const s of G.stones) {
    if (s.out || s.moving) continue;
    const d = Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y);
    if (d <= HOUSE.r + STONE_R && d < bestD) { bestD = d; best = s; }
  }
  return best;
}

// --- AI skip: reads the house, picks draw / guard / takeout / freeze ---
function planAiShot() {
  const shot = shotStone();
  const mine = G.stones.filter(s => !s.out && s.team === 1);
  const err = () => (rng() - 0.5) * 2;
  let target, powerBoost = 0, curl = 0.4 + rng() * 0.3, label = 'draw';
  const lastStone = G.thrown[1] === STONES_PER_END - 1;

  if (shot && shot.team === 0) {
    // Opponent counts: remove it if open, freeze or draw around if buried.
    const guards = G.stones.filter(s => !s.out && s.x < shot.x - 30 && Math.abs(s.y - shot.y) < 46);
    if (guards.length === 0 && (lastStone || rng() < 0.72)) {
      target = { x: shot.x, y: shot.y }; powerBoost = 0.23; curl = 0.1; label = 'takeout';
    } else if (rng() < 0.5) {
      target = { x: shot.x - STONE_R * 2.1, y: shot.y }; label = 'freeze';
    } else {
      target = { x: HOUSE.x - 26, y: HOUSE.y + (shot.y > HOUSE.y ? -52 : 52) }; label = 'draw around';
    }
  } else if (shot && shot.team === 1) {
    // Already counting: guard the shot stone or add a second counter.
    if (rng() < 0.55 && G.thrown[0] < STONES_PER_END) {
      target = { x: shot.x - 190, y: shot.y + err() * 14 }; label = 'guard';
    } else {
      target = { x: HOUSE.x + err() * 34, y: HOUSE.y + err() * 54 }; label = 'draw for two';
    }
  } else if (mine.length === 0 && rng() < 0.4 && !lastStone) {
    target = { x: HOUSE.x - 215, y: HOUSE.y + (rng() < 0.5 ? -58 : 58) }; label = 'corner guard';
  } else {
    target = { x: HOUSE.x + err() * 22, y: HOUSE.y + err() * 40 }; label = 'draw to the button';
  }

  const dx = target.x - HACK_X, dy = target.y - CENTRE_Y;
  const dist = Math.hypot(dx, dy);
  // Compensate the curl: aim off-line so rotation bends the stone back.
  const travel = dist / Math.max(120, speedForPower(powerForDistance(dist)) * 0.55);
  const bend = 0.5 * CURL_ACCEL * Math.abs(curl) * travel * travel * 0.55;
  const side = rng() < 0.5 ? 1 : -1;
  const aimY = target.y - Math.sign(curl) * bend * side * 0 + (curl > 0 ? -bend : bend);
  const angle = Math.atan2(aimY - CENTRE_Y, dx) + err() * 0.006;
  const power = clamp(powerForDistance(dist) + powerBoost + err() * 0.016, 0.05, 1);
  return { angle, power, curl: curl * (aimY < target.y ? 1 : -1), label };
}

// --- Physics ---
function stepPhysics(dt) {
  const moving = G.stones.filter(s => s.moving && !s.out);
  let fastest = 0;
  for (const s of moving) {
    const speed = Math.hypot(s.vx, s.vy);
    fastest = Math.max(fastest, speed);
    if (speed < 4) { s.vx = 0; s.vy = 0; s.moving = false; continue; }
    const sweepingThis = G.sweeping && speed > 12;
    const friction = sweepingThis ? SWEEP_FRICTION : FRICTION;
    // Curl: lateral acceleration, stronger as the stone slows, tamed by sweeping.
    const curlScale = clamp(190 / (speed + 90), 0.45, 1.5) * (sweepingThis ? 0.42 : 1);
    const px = -s.vy / speed, py = s.vx / speed;
    s.vx += px * s.spin * CURL_ACCEL * curlScale * dt;
    s.vy += py * s.spin * CURL_ACCEL * curlScale * dt;
    const decel = Math.min(speed, friction * dt);
    s.vx -= (s.vx / speed) * decel;
    s.vy -= (s.vy / speed) * decel;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.angle += s.spin * dt * 1.6;
    if (sweepingThis) {
      s.swept += dt;
      spawnBrush(s);
    }
    // Out of play: across a sideline, or fully past the back line.
    if (s.y < SHEET.y + STONE_R * 0.4 || s.y > SHEET.y + SHEET.h - STONE_R * 0.4 || s.x > BACK_X + STONE_R) {
      s.out = true; s.moving = false;
      burst(s.x, s.y, '#cfe8f7', 10);
    }
    if (s.x < SHEET.x + STONE_R) { s.x = SHEET.x + STONE_R; s.vx = Math.abs(s.vx) * 0.4; }
  }
  // Stone-on-stone collisions: equal mass, lively granite restitution.
  for (let i = 0; i < G.stones.length; i++) {
    for (let j = i + 1; j < G.stones.length; j++) {
      const a = G.stones[i], b = G.stones[j];
      if (a.out || b.out) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = STONE_R * 2;
      if (d === 0 || d >= min) continue;
      const nx = dx / d, ny = dy / d;
      const overlap = (min - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const along = rvx * nx + rvy * ny;
      if (along < 0) {
        const impulse = -(1 + 0.92) * along / 2;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
        a.moving = b.moving = true;
        const hit = clamp(Math.abs(along) / 260, 0.15, 1);
        sound.clack(hit);
        burst((a.x + b.x) / 2, (a.y + b.y) / 2, '#ffffff', Math.round(4 + hit * 10));
        G.lastShot = hit > 0.55 ? 'Big hit! Granite on granite.' : 'Stone makes contact.';
      }
    }
  }
  sound.setSlide(fastest / 480);
  sound.setSweep(G.sweeping && fastest > 12);
  return G.stones.some(s => s.moving && !s.out);
}

function spawnBrush(stone) {
  const speed = Math.hypot(stone.vx, stone.vy) || 1;
  const fx = stone.vx / speed, fy = stone.vy / speed;
  for (const side of [-1, 1]) {
    G.brushTrail.push({
      x: stone.x + fx * (STONE_R + 12) - fy * side * 15 + (rng() - 0.5) * 8,
      y: stone.y + fy * (STONE_R + 12) + fx * side * 15 + (rng() - 0.5) * 8,
      life: 1, side, angle: Math.atan2(fy, fx),
    });
  }
  if (G.brushTrail.length > 420) G.brushTrail.splice(0, G.brushTrail.length - 420);
}

function burst(x, y, colour, n) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, sp = 24 + rng() * 90;
    G.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.7 + rng() * 0.5, colour });
  }
}

// Hog-line rule, simplified: a stone that never reaches the hog line and
// touches nothing is removed (guards must cross it to count as in play).
function settleShot() {
  sound.silenceLoops();
  G.sweeping = false;
  const justThrown = G.stones[G.stones.length - 1];
  if (justThrown && !justThrown.out && justThrown.x < HOG_X) {
    justThrown.out = true;
    G.message = 'Hogged! The stone never crossed the hog line.';
    burst(justThrown.x, justThrown.y, '#ffd9a8', 12);
  }
  const shot = shotStone();
  if (shot) {
    G.message = `${TEAMS[shot.team].name} holds shot stone, ` +
      `${Math.round(Math.hypot(shot.x - HOUSE.x, shot.y - HOUSE.y))} px from the button.`;
  } else if (!G.message.startsWith('Hogged')) {
    G.message = 'House is empty. Draw one in.';
  }
  const done = G.thrown[0] >= STONES_PER_END && G.thrown[1] >= STONES_PER_END;
  if (done) { scoreEnd(); return; }
  G.turn = 1 - G.turn;
  if (G.turn === 1) {
    G.mode = 'aiThink'; G.aiTimer = 1.15; G.aiPlan = null;
    G.message = 'Frost skip is reading the house…';
  } else {
    G.mode = 'aim'; resetAim();
    G.message = `Your stone ${G.thrown[0] + 1} of ${STONES_PER_END}.`;
    say(G.message);
  }
}

function scoreEnd() {
  const inHouse = G.stones.filter(s => !s.out &&
    Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) <= HOUSE.r + STONE_R)
    .sort((a, b) => dist2(a, HOUSE) - dist2(b, HOUSE));
  let points = [0, 0];
  if (inHouse.length) {
    const winner = inHouse[0].team;
    const oppBest = inHouse.find(s => s.team !== winner);
    const limit = oppBest ? Math.hypot(oppBest.x - HOUSE.x, oppBest.y - HOUSE.y) : Infinity;
    points[winner] = inHouse.filter(s => s.team === winner &&
      Math.hypot(s.x - HOUSE.x, s.y - HOUSE.y) < limit).length;
  }
  G.endScores.push(points);
  G.score[0] += points[0]; G.score[1] += points[1];
  G.mode = 'endScore';
  const scored = points[0] > 0 ? 0 : points[1] > 0 ? 1 : -1;
  if (scored === -1) {
    banner(`End ${G.end}: blank end`, `${TEAMS[G.hammer].name} keeps the hammer.`, 4);
    sound.chime(false);
  } else {
    banner(`End ${G.end}: ${TEAMS[scored].name} scores ${points[scored]}`,
      `Match: Ember ${G.score[0]} — ${G.score[1]} Frost. Hammer to ${TEAMS[1 - scored].name}.`, 4);
    sound.chime(scored === 0);
    G.nextHammer = 1 - scored;
  }
  if (scored === -1) G.nextHammer = G.hammer;
  say(G.banner + '. ' + G.bannerSub);
}

function advanceAfterEnd() {
  if (G.end >= TOTAL_ENDS) {
    G.mode = 'gameOver';
    G.winner = G.score[0] === G.score[1] ? -1 : (G.score[0] > G.score[1] ? 0 : 1);
    sound.chime(G.winner === 0);
    say(G.winner === -1 ? 'Match tied.' : `${TEAMS[G.winner].name} wins the match.`);
    return;
  }
  G.end++;
  G.hammer = G.nextHammer ?? G.hammer;
  startEnd();
  if (G.turn === 0) G.mode = 'aim';
  banner(`End ${G.end} of ${TOTAL_ENDS}`,
    `${TEAMS[G.hammer].name} holds the hammer. Ember ${G.score[0]} — ${G.score[1]} Frost.`);
}

// --- Update ---
let lastTime = performance.now();
function update(now) {
  const dt = Math.min(0.033, (now - lastTime) / 1000);
  lastTime = now;
  if (!G.paused && !G.help) {
    if (G.mode === 'sliding') {
      G.shotClock += dt;
      // AI sweeps its own stone when it looks light; you sweep yours.
      const active = G.stones[G.stones.length - 1];
      if (active && active.team === 1 && active.moving) {
        const speed = Math.hypot(active.vx, active.vy);
        G.sweeping = speed > 40 && active.x < HOUSE.x - 60 && rng() < 0.9;
      }
      let stillMoving = false;
      const steps = 3;
      for (let i = 0; i < steps; i++) stillMoving = stepPhysics(dt / steps);
      if (!stillMoving && G.shotClock > 0.4) settleShot();
    } else if (G.mode === 'aiThink') {
      G.aiTimer -= dt;
      if (!G.aiPlan) G.aiPlan = planAiShot();
      if (G.aiTimer <= 0) {
        const plan = G.aiPlan; G.aiPlan = null;
        G.lastShot = `Frost calls the ${plan.label}.`;
        G.message = G.lastShot;
        releaseStone(1, plan.angle, plan.power, plan.curl);
      }
    }
    for (const t of G.brushTrail) t.life -= dt * 0.55;
    G.brushTrail = G.brushTrail.filter(t => t.life > 0);
    for (const p of G.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 0.92; p.vy *= 0.92; p.life -= dt;
    }
    G.particles = G.particles.filter(p => p.life > 0);
  }
  draw(now / 1000);
}

// --- Rendering ---
let icePattern = null;
function makeIce() {
  const c = document.createElement('canvas');
  c.width = SHEET.w; c.height = SHEET.h;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, SHEET.w, SHEET.h);
  grad.addColorStop(0, '#dceef8');
  grad.addColorStop(0.45, '#c4e2f2');
  grad.addColorStop(1, '#a9d2ea');
  g.fillStyle = grad;
  g.fillRect(0, 0, SHEET.w, SHEET.h);
  // Pebbled ice texture.
  const r = mulberry32(99);
  for (let i = 0; i < 5200; i++) {
    const x = r() * SHEET.w, y = r() * SHEET.h, rad = 0.7 + r() * 1.9;
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(120,175,210,0.35)';
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  // Faint skate/sweep sheen bands.
  for (let i = 0; i < 26; i++) {
    g.strokeStyle = `rgba(255,255,255,${0.05 + r() * 0.07})`;
    g.lineWidth = 6 + r() * 22;
    g.beginPath();
    const y = r() * SHEET.h;
    g.moveTo(0, y);
    g.bezierCurveTo(SHEET.w * 0.3, y + (r() - 0.5) * 90, SHEET.w * 0.7, y + (r() - 0.5) * 90, SHEET.w, y);
    g.stroke();
  }
  return c;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawSheet() {
  // Arena surround and boards.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#10273c'); bg.addColorStop(1, '#081826');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#1b3a55';
  roundRect(ctx, SHEET.x - 14, SHEET.y - 14, SHEET.w + 28, SHEET.h + 28, 22); ctx.fill();
  ctx.strokeStyle = '#d8b25c'; ctx.lineWidth = 3;
  roundRect(ctx, SHEET.x - 14, SHEET.y - 14, SHEET.w + 28, SHEET.h + 28, 22); ctx.stroke();

  if (!icePattern) icePattern = makeIce();
  ctx.save();
  roundRect(ctx, SHEET.x, SHEET.y, SHEET.w, SHEET.h, 14);
  ctx.clip();
  ctx.drawImage(icePattern, SHEET.x, SHEET.y);
  // House rings: 12ft teal, 8ft white, 4ft amber, button.
  const rings = [
    [HOUSE.r, '#1f7a8c'], [HOUSE.r * 0.67, '#f4fafc'],
    [HOUSE.r * 0.34, '#e8a33d'], [15, '#f4fafc'],
  ];
  for (const [r, colour] of rings) {
    ctx.fillStyle = colour;
    ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(20,60,90,0.55)'; ctx.lineWidth = 2;
  for (const [r] of rings) {
    ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, Math.PI * 2); ctx.stroke();
  }
  // Sheet markings: centre line, tee line, hog line, back line, hack.
  ctx.strokeStyle = 'rgba(30,90,140,0.5)'; ctx.lineWidth = 2;
  line(SHEET.x + 8, CENTRE_Y, SHEET.x + SHEET.w - 8, CENTRE_Y);
  line(HOUSE.x, SHEET.y + 8, HOUSE.x, SHEET.y + SHEET.h - 8);
  ctx.strokeStyle = 'rgba(190,60,40,0.75)'; ctx.lineWidth = 5;
  line(HOG_X, SHEET.y + 6, HOG_X, SHEET.y + SHEET.h - 6);
  ctx.strokeStyle = 'rgba(30,90,140,0.65)'; ctx.lineWidth = 4;
  line(BACK_X, SHEET.y + 6, BACK_X, SHEET.y + SHEET.h - 6);
  ctx.fillStyle = '#33475c';
  roundRect(ctx, HACK_X - 26, CENTRE_Y - 30, 12, 24, 4); ctx.fill();
  roundRect(ctx, HACK_X - 26, CENTRE_Y + 6, 12, 24, 4); ctx.fill();
  ctx.fillStyle = 'rgba(20,60,90,0.75)';
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('HOG LINE', HOG_X, SHEET.y + 26);
  ctx.textAlign = 'right';
  ctx.fillText('BACK LINE', SHEET.x + SHEET.w - 10, SHEET.y + 26);
  ctx.textAlign = 'center';
  ctx.fillText('THE HOUSE', HOUSE.x, HOUSE.y - HOUSE.r - 12);
  // Brush trail: polished streaks where sweepers have worked.
  for (const t of G.brushTrail) {
    ctx.save();
    ctx.translate(t.x, t.y); ctx.rotate(t.angle);
    ctx.fillStyle = `rgba(255,255,255,${0.34 * t.life})`;
    ctx.beginPath(); ctx.ellipse(0, 0, 17, 5.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}
function line(x1, y1, x2, y2) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function drawStone(s, now) {
  const team = TEAMS[s.team];
  // Shadow.
  ctx.fillStyle = 'rgba(15,45,75,0.32)';
  ctx.beginPath();
  ctx.ellipse(s.x + 5, s.y + 7, STONE_R + 2, STONE_R - 2, 0, 0, Math.PI * 2);
  ctx.fill();
  // Granite body with radial shading.
  const grad = ctx.createRadialGradient(s.x - 6, s.y - 7, 3, s.x, s.y, STONE_R + 2);
  grad.addColorStop(0, '#f2f5f7');
  grad.addColorStop(0.55, '#b9c4cc');
  grad.addColorStop(1, '#6e7d88');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(40,55,70,0.65)'; ctx.lineWidth = 1.6; ctx.stroke();
  // Running band.
  ctx.strokeStyle = 'rgba(90,110,125,0.8)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R - 3.5, 0, Math.PI * 2); ctx.stroke();
  // Coloured top and handle, rotating with the stone's spin.
  ctx.fillStyle = team.main;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R - 6.5, 0, Math.PI * 2); ctx.fill();
  const hg = ctx.createRadialGradient(s.x - 4, s.y - 5, 2, s.x, s.y, STONE_R - 5);
  hg.addColorStop(0, team.light); hg.addColorStop(1, team.dark);
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R - 6.5, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(s.x, s.y); ctx.rotate(s.angle);
  ctx.fillStyle = team.handle;
  roundRect(ctx, -9, -3.4, 18, 6.8, 3.4); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.arc(7.5, 0, 2.4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // Shot stone marker.
  if (shotStone() === s && !s.moving) {
    const pulse = 3 + Math.sin(now * 4) * 1.6;
    ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R + pulse, 0, Math.PI * 2); ctx.stroke();
  }
}

function drawSweepers(now) {
  if (!G.sweeping || G.mode !== 'sliding') return;
  const s = G.stones[G.stones.length - 1];
  if (!s || !s.moving) return;
  const speed = Math.hypot(s.vx, s.vy) || 1;
  const fx = s.vx / speed, fy = s.vy / speed;
  for (const side of [-1, 1]) {
    const sway = Math.sin(now * 26 + side * 2.1) * 9;
    const bx = s.x + fx * (STONE_R + 16) - fy * (side * 20 + sway * 0.4);
    const by = s.y + fy * (STONE_R + 16) + fx * (side * 20 + sway * 0.4);
    // Brush head with bristles, angled across the stone's path.
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(Math.atan2(fy, fx) + Math.PI / 2 + sway * 0.012);
    ctx.fillStyle = TEAMS[s.team].main;
    roundRect(ctx, -21, -6, 42, 12, 5); ctx.fill();
    ctx.strokeStyle = 'rgba(255,244,214,0.95)'; ctx.lineWidth = 2;
    for (let i = -18; i <= 18; i += 6) line(i, 6, i + sway * 0.25, 13);
    ctx.restore();
    // Handle trailing back toward the sweeper.
    ctx.strokeStyle = 'rgba(90,64,40,0.9)'; ctx.lineWidth = 4;
    line(bx, by, bx - fx * 34 - fy * side * 16, by - fy * 34 + fx * side * 16);
  }
  ctx.fillStyle = 'rgba(10,35,60,0.82)';
  roundRect(ctx, s.x - 58, s.y - STONE_R - 44, 116, 26, 13); ctx.fill();
  ctx.fillStyle = '#ffe9a8';
  ctx.font = '800 15px system-ui, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('SWEEPING!', s.x, s.y - STONE_R - 26);
}

function drawAimGuide() {
  if (G.mode !== 'aim' || G.turn !== 0) return;
  // Simulate the delivery (no collisions) and dot the predicted path.
  let x = HACK_X, y = CENTRE_Y;
  let vx = Math.cos(G.aimAngle) * speedForPower(G.power);
  let vy = Math.sin(G.aimAngle) * speedForPower(G.power);
  const dt = 1 / 30;
  for (let i = 0; i < 260; i++) {
    const speed = Math.hypot(vx, vy);
    if (speed < 6) break;
    const curlScale = clamp(190 / (speed + 90), 0.45, 1.5);
    vx += (-vy / speed) * G.curl * CURL_ACCEL * curlScale * dt;
    vy += (vx / speed) * G.curl * CURL_ACCEL * curlScale * dt;
    const decel = Math.min(speed, FRICTION * dt);
    vx -= (vx / speed) * decel; vy -= (vy / speed) * decel;
    x += vx * dt; y += vy * dt;
    if (i % 4 === 0) {
      ctx.fillStyle = `rgba(228,87,46,${0.85 - i / 340})`;
      ctx.beginPath(); ctx.arc(x, y, 4.2, 0, Math.PI * 2); ctx.fill();
    }
    if (x > BACK_X || y < SHEET.y || y > SHEET.y + SHEET.h) break;
  }
  // Ghost stone at the predicted rest point.
  ctx.strokeStyle = 'rgba(228,87,46,0.9)'; ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 5]);
  ctx.beginPath(); ctx.arc(x, y, STONE_R, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  // Stone in hand at the hack.
  drawStone({ x: HACK_X, y: CENTRE_Y, team: 0, angle: G.curl * 0.7, moving: false, out: false }, 0);
}

const buttons = [];
function button(id, x, y, w, h, label, opts = {}) {
  buttons.push({ id, x, y, w, h });
  const active = opts.active;
  ctx.fillStyle = active ? '#e4572e' : (opts.primary ? '#1f7a8c' : 'rgba(255,255,255,0.1)');
  roundRect(ctx, x, y, w, h, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${opts.font || 15}px system-ui, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + h / 2 + 1);
  ctx.textBaseline = 'alphabetic';
}

function meter(x, y, w, label, value01, colour, valueText) {
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '700 13px system-ui, sans-serif'; ctx.textAlign = 'left';
  ctx.fillText(label, x, y - 6);
  ctx.textAlign = 'right'; ctx.fillText(valueText, x + w, y - 6);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(ctx, x, y, w, 13, 6); ctx.fill();
  ctx.fillStyle = colour;
  roundRect(ctx, x, y, Math.max(10, w * clamp(value01, 0, 1)), 13, 6); ctx.fill();
}

function drawPanel(now) {
  buttons.length = 0;
  ctx.fillStyle = 'rgba(8,24,40,0.92)';
  roundRect(ctx, 14, 14, 238, H - 28, 18); ctx.fill();
  ctx.strokeStyle = 'rgba(216,178,92,0.65)'; ctx.lineWidth = 2; ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd34d';
  ctx.font = '900 25px Georgia, serif';
  ctx.fillText('Granite & Glass', 30, 52);
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillText('CURLING CLUB · 4 ENDS', 30, 74);

  // End / hammer / scoreboard.
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  roundRect(ctx, 28, 90, 210, 118, 12); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillText(`END ${Math.min(G.end, TOTAL_ENDS)} / ${TOTAL_ENDS}`, 42, 118);
  ctx.font = '700 14px system-ui, sans-serif';
  ctx.fillStyle = '#ffd34d';
  ctx.fillText(`🔨 Hammer: ${TEAMS[G.hammer].name}`, 42, 142);
  for (let t = 0; t < 2; t++) {
    const y = 168 + t * 26;
    ctx.fillStyle = TEAMS[t].main;
    ctx.beginPath(); ctx.arc(52, y - 5, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px system-ui, sans-serif';
    ctx.fillText(`${TEAMS[t].name} (${TEAMS[t].short})`, 68, y);
    ctx.textAlign = 'right';
    ctx.font = '900 19px system-ui, sans-serif';
    ctx.fillText(String(G.score[t]), 226, y);
    ctx.textAlign = 'left';
  }
  // Per-end scores strip.
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  const strip = G.endScores.map((p, i) => `E${i + 1} ${p[0]}–${p[1]}`).join('   ') || 'No ends scored yet';
  ctx.fillText(strip, 42, 202 + 14);

  // Stones remaining pips.
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillText('Stones left this end', 30, 248);
  for (let t = 0; t < 2; t++) {
    for (let i = 0; i < STONES_PER_END; i++) {
      const x = 38 + i * 25, y = 268 + t * 26;
      const left = i < STONES_PER_END - G.thrown[t];
      ctx.fillStyle = left ? TEAMS[t].main : 'rgba(255,255,255,0.16)';
      ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
      if (left) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath(); ctx.arc(x - 3, y - 3, 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  ctx.fillStyle = '#ffd34d';
  ctx.font = '800 15px system-ui, sans-serif';
  const turnText = G.mode === 'gameOver' ? 'Match complete'
    : G.mode === 'endScore' ? `End ${G.end} scored`
    : G.turn === 0 ? '▶ Your throw' : '▶ Frost to throw';
  ctx.fillText(turnText, 30, 332);

  // Weight and curl meters.
  const weightLabel = G.power < 0.3 ? 'guard' : G.power < 0.52 ? 'draw' : G.power < 0.72 ? 'hit' : 'peel!';
  meter(30, 366, 206, 'WEIGHT · W/S', G.power, '#e8a33d',
    `${Math.round(G.power * 100)}% ${weightLabel}`);
  meter(30, 414, 206, 'CURL · Q/E', (G.curl + 1) / 2, '#2e9fc2',
    G.curl === 0 ? 'straight' : `${G.curl > 0 ? '↷ in-turn' : '↶ out-turn'} ${Math.abs(G.curl).toFixed(1)}`);

  // Shot presets + release.
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillText('Call the shot (1–4)', 30, 452);
  button('preset-draw', 30, 462, 98, 34, '1 Draw');
  button('preset-guard', 138, 462, 98, 34, '2 Guard');
  button('preset-takeout', 30, 504, 98, 34, '3 Takeout');
  button('preset-freeze', 138, 504, 98, 34, '4 Freeze');
  button('throw', 30, 548, 206, 46,
    G.mode === 'aim' && G.turn === 0 ? 'RELEASE STONE  (Space)' : '— stone in play —',
    { primary: true, font: 16, active: G.mode === 'aim' && G.turn === 0 });

  button('help', 30, 606, 64, 34, 'Help');
  button('sound', 102, 606, 64, 34, sound.muted ? 'Muted' : 'Sound');
  button('restart', 174, 606, 62, 34, 'Restart');

  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '600 12px system-ui, sans-serif';
  wrapText(G.message, 30, 662, 208, 16, 3);
}

function wrapText(text, x, y, maxW, lineH, maxLines) {
  const words = text.split(' ');
  let lineText = '', lines = 0;
  for (const word of words) {
    const test = lineText ? lineText + ' ' + word : word;
    if (ctx.measureText(test).width > maxW && lineText) {
      ctx.fillText(lineText, x, y + lines * lineH);
      lines++; lineText = word;
      if (lines >= maxLines) return;
    } else lineText = test;
  }
  if (lineText && lines < maxLines) ctx.fillText(lineText, x, y + lines * lineH);
}

function drawBanner(now) {
  if (now > G.bannerUntil || !G.banner) return;
  const w = 640, x = (W - w) / 2 + 110, y = 84;
  ctx.fillStyle = 'rgba(8,24,40,0.88)';
  roundRect(ctx, x, y, w, G.bannerSub ? 86 : 58, 16); ctx.fill();
  ctx.strokeStyle = '#d8b25c'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#ffd34d';
  ctx.font = '900 27px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText(G.banner, x + w / 2, y + 38);
  if (G.bannerSub) {
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = '600 16px system-ui, sans-serif';
    ctx.fillText(G.bannerSub, x + w / 2, y + 66);
  }
}

function overlayBox(w, h) {
  ctx.fillStyle = 'rgba(5,16,28,0.72)';
  ctx.fillRect(0, 0, W, H);
  const x = (W - w) / 2 + 110, y = (H - h) / 2;
  ctx.fillStyle = 'rgba(10,30,50,0.97)';
  roundRect(ctx, x, y, w, h, 22); ctx.fill();
  ctx.strokeStyle = '#d8b25c'; ctx.lineWidth = 2.5; ctx.stroke();
  return { x, y, w, h };
}

function drawTitle() {
  const b = overlayBox(660, 470);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd34d';
  ctx.font = '900 52px Georgia, serif';
  ctx.fillText('Granite & Glass', b.x + b.w / 2, b.y + 84);
  ctx.fillStyle = '#a9d6f5';
  ctx.font = '700 19px system-ui, sans-serif';
  ctx.fillText('C U R L I N G   C L U B', b.x + b.w / 2, b.y + 118);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '600 17px system-ui, sans-serif';
  const lines = [
    'Skip the Ember rink against the Frost AI: 4 ends, 8 stones a side.',
    'Aim with the mouse · W/S weight · Q/E curl · Space to release.',
    'Then sweep (hold mouse or Space) to stretch the stone and hold its line.',
    'Closest stones to the button score. Winner of an end gives up the hammer.',
    'Call draws, guards, takeouts and freezes — or trust your own line.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, b.x + b.w / 2, b.y + 166 + i * 30));
  button('start', b.x + b.w / 2 - 130, b.y + 340, 260, 56, '▶  Take the ice', { primary: true, font: 20 });
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText('Keyboard + mouse · H help · P pause · M mute · R restart', b.x + b.w / 2, b.y + 434);
}

function drawHelp() {
  const b = overlayBox(680, 500);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffd34d';
  ctx.font = '900 34px Georgia, serif';
  ctx.fillText('How to curl', b.x + 44, b.y + 62);
  ctx.fillStyle = 'rgba(255,255,255,0.93)';
  ctx.font = '600 16.5px system-ui, sans-serif';
  const lines = [
    '🎯  Aim — move the mouse; A/D or ←/→ fine-tunes the line.',
    '⚖️  Weight — W/S, ↑/↓ or the mouse wheel. The dotted path previews',
    '      where the stone should settle before it meets other stones.',
    '🌀  Curl — Q/E sets rotation; the stone bends late as it slows.',
    '🚀  Release — Space, Enter, or the RELEASE button.',
    '🧹  Sweep — hold mouse or Space while your stone slides: sweeping',
    '      cuts friction and straightens curl, so a light stone travels',
    '      farther. The brush trail shows where your sweepers worked.',
    '🥌  Scoring — after 8 stones each, the team with the closest stone',
    '      to the button scores one per stone closer than the opponent\'s',
    '      best. Stones must cross the hog line and stay in bounds.',
    '🔨  Hammer — last stone of the end. Score and you hand it over;',
    '      blank the end and the hammer stays where it is.',
    '',
    'Presets 1–4 call a draw, guard, takeout or freeze. P pauses,',
    'M mutes, R restarts the match. Press H or Esc to close.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, b.x + 44, b.y + 104 + i * 26));
}

function drawEndScore() {
  const b = overlayBox(560, 320);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd34d';
  ctx.font = '900 38px Georgia, serif';
  ctx.fillText(`End ${G.end} complete`, b.x + b.w / 2, b.y + 70);
  const p = G.endScores[G.endScores.length - 1] || [0, 0];
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.font = '700 20px system-ui, sans-serif';
  ctx.fillText(p[0] || p[1]
    ? `${TEAMS[p[0] ? 0 : 1].name} scores ${Math.max(p[0], p[1])} this end.`
    : 'Blank end — no score.', b.x + b.w / 2, b.y + 116);
  ctx.font = '900 30px system-ui, sans-serif';
  ctx.fillText(`Ember ${G.score[0]}  —  ${G.score[1]} Frost`, b.x + b.w / 2, b.y + 166);
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText(G.end >= TOTAL_ENDS ? 'That was the final end.'
    : `${TEAMS[G.nextHammer ?? G.hammer].name} will hold the hammer in end ${G.end + 1}.`,
    b.x + b.w / 2, b.y + 202);
  button('continue', b.x + b.w / 2 - 120, b.y + 232, 240, 50,
    G.end >= TOTAL_ENDS ? 'See final result' : `Start end ${G.end + 1}`, { primary: true, font: 18 });
}

function drawGameOver() {
  const b = overlayBox(600, 400);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd34d';
  ctx.font = '900 46px Georgia, serif';
  ctx.fillText(G.winner === -1 ? 'Honours even!' : `${TEAMS[G.winner].name} wins!`,
    b.x + b.w / 2, b.y + 84);
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.fillText(`Ember ${G.score[0]}  —  ${G.score[1]} Frost`, b.x + b.w / 2, b.y + 146);
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText(G.endScores.map((p, i) => `End ${i + 1}: ${p[0]}–${p[1]}`).join('   ·   '),
    b.x + b.w / 2, b.y + 192);
  ctx.fillText(G.winner === 0 ? 'The club trophy stays with Ember. Fine skipping!'
    : G.winner === 1 ? 'Frost takes the trophy this time. Run it back?'
    : 'A dead heat on the ice. One more match to settle it?',
    b.x + b.w / 2, b.y + 232);
  button('again', b.x + b.w / 2 - 130, b.y + 272, 260, 56, '↻  Play again', { primary: true, font: 20 });
}

function draw(now) {
  // Fit the 1280x720 stage into the window, letterboxed.
  const scale = Math.min(canvas.width / W, canvas.height / H);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#081826';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale,
    (canvas.width - W * scale) / 2, (canvas.height - H * scale) / 2);

  drawSheet();
  drawAimGuide();
  for (const s of G.stones) if (!s.out) drawStone(s, now);
  drawSweepers(now);
  for (const p of G.particles) {
    ctx.fillStyle = p.colour;
    ctx.globalAlpha = clamp(p.life, 0, 1);
    ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawPanel(now);
  drawBanner(now);
  if (G.mode === 'title') drawTitle();
  if (G.mode === 'endScore') drawEndScore();
  if (G.mode === 'gameOver') drawGameOver();
  if (G.help) drawHelp();
  if (G.paused && !G.help) {
    ctx.fillStyle = 'rgba(5,16,28,0.55)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 44px Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillText('Paused — press P to resume', W / 2 + 110, H / 2);
  }
}

// --- Input ---
function toStage(event) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H);
  return {
    x: (event.clientX - rect.left - (rect.width - W * scale) / 2) / scale,
    y: (event.clientY - rect.top - (rect.height - H * scale) / 2) / scale,
  };
}

canvas.addEventListener('mousemove', (event) => {
  const p = toStage(event);
  G.mouse.x = p.x; G.mouse.y = p.y;
  if (G.mode === 'aim' && G.turn === 0 && p.x > HACK_X + 30) {
    G.aimAngle = clamp(Math.atan2(p.y - CENTRE_Y, p.x - HACK_X), -0.24, 0.24);
  }
});
canvas.addEventListener('mousedown', (event) => {
  sound.ensure();
  const p = toStage(event);
  G.mouse.down = true;
  const hit = [...buttons].reverse().find(b =>
    p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  if (hit) { pressButton(hit.id); return; }
  if (G.mode === 'sliding') G.sweeping = true;
});
window.addEventListener('mouseup', () => {
  G.mouse.down = false;
  if (G.mode === 'sliding') {
    const active = G.stones[G.stones.length - 1];
    if (active && active.team === 0) G.sweeping = false;
  }
});
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  if (G.mode === 'aim' && G.turn === 0) {
    G.power = clamp(G.power - Math.sign(event.deltaY) * 0.02, 0.05, 1);
  }
}, { passive: false });

function pressButton(id) {
  sound.ensure();
  if (id === 'start' || id === 'again') newGame();
  else if (id === 'throw') playerThrow();
  else if (id === 'continue') advanceAfterEnd();
  else if (id === 'help') G.help = !G.help;
  else if (id === 'sound') { sound.ensure(); sound.toggleMute(); }
  else if (id === 'restart') newGame();
  else if (id.startsWith('preset-')) applyPreset(id.slice(7));
}

window.addEventListener('keydown', (event) => {
  const k = event.key.toLowerCase();
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) event.preventDefault();
  sound.ensure();
  if (k === 'h' || k === 'escape') { G.help = k === 'escape' ? false : !G.help; return; }
  if (k === 'p') { G.paused = !G.paused; return; }
  if (k === 'm') { sound.toggleMute(); return; }
  if (k === 'r') { newGame(); return; }
  if (G.mode === 'title' && (k === ' ' || k === 'enter')) { newGame(); return; }
  if (G.mode === 'endScore' && (k === ' ' || k === 'enter')) { advanceAfterEnd(); return; }
  if (G.mode === 'gameOver' && (k === ' ' || k === 'enter')) { newGame(); return; }
  if (G.mode === 'aim' && G.turn === 0) {
    if (k === 'w' || k === 'arrowup') G.power = clamp(G.power + 0.02, 0.05, 1);
    else if (k === 's' || k === 'arrowdown') G.power = clamp(G.power - 0.02, 0.05, 1);
    else if (k === 'a' || k === 'arrowleft') G.aimAngle = clamp(G.aimAngle - 0.004, -0.24, 0.24);
    else if (k === 'd' || k === 'arrowright') G.aimAngle = clamp(G.aimAngle + 0.004, -0.24, 0.24);
    else if (k === 'q') G.curl = clamp(G.curl - 0.1, -1, 1);
    else if (k === 'e') G.curl = clamp(G.curl + 0.1, -1, 1);
    else if (k === '1') applyPreset('draw');
    else if (k === '2') applyPreset('guard');
    else if (k === '3') applyPreset('takeout');
    else if (k === '4') applyPreset('freeze');
    else if (k === ' ' || k === 'enter') playerThrow();
  } else if (G.mode === 'sliding' && k === ' ') {
    const active = G.stones[G.stones.length - 1];
    if (active && active.team === 0) G.sweeping = true;
  }
});
window.addEventListener('keyup', (event) => {
  if (event.key === ' ') {
    const active = G.stones[G.stones.length - 1];
    if (active && active.team === 0) G.sweeping = false;
  }
});

function resize() {
  canvas.width = window.innerWidth * (window.devicePixelRatio || 1);
  canvas.height = window.innerHeight * (window.devicePixelRatio || 1);
}
window.addEventListener('resize', resize);
resize();

// --- Screenshot / demo scenes (?shot=cover|aim|sweep|end) ---
// Deterministic mid-match states rendered by the game's own code, so the
// entry screenshots show real play: house, both teams, brush trail,
// end, hammer and score all on screen.
function placeStone(team, x, y, angle = 0.6) {
  const s = { x, y, vx: 0, vy: 0, team, spin: 0.4, angle, moving: false, out: false, swept: 0 };
  G.stones.push(s);
  return s;
}
function setupShot(kind) {
  G.demo = true;
  G.end = 3; G.hammer = 0; G.score = [4, 3];
  G.endScores = [[2, 0], [0, 2], [2, 1]].slice(0, 2);
  G.endScores = [[2, 0], [2, 3]];
  G.score = [4, 3];
  if (kind === 'cover' || kind === 'aim') {
    G.mode = 'aim'; G.turn = 0; G.thrown = [5, 6];
    placeStone(1, HOUSE.x - 8, HOUSE.y - 30, 0.4);          // Frost shot stone
    placeStone(0, HOUSE.x + 44, HOUSE.y + 38, 1.9);         // Ember counter
    placeStone(1, HOUSE.x - 58, HOUSE.y + 52, 2.6);
    placeStone(0, HOUSE.x - 196, HOUSE.y - 66, 0.9);        // Ember guard
    placeStone(1, HOUSE.x - 238, HOUSE.y + 84, 3.4);        // Frost guard
    placeStone(0, HOUSE.x + 86, HOUSE.y - 58, 1.2);
    placeStone(1, 760, CENTRE_Y + 128, 2.2);
    resetAim();
    G.aimAngle = Math.atan2(HOUSE.y - 78 - CENTRE_Y, HOUSE.x - 6 - HACK_X);
    G.power = 0.395; G.curl = 0.5;
    G.message = 'End 3: Frost holds shot. Draw around the guard to score.';
    banner('End 3 — you hold the hammer', 'Ember 4 — 3 Frost · Frost holds shot stone', 9999);
    if (kind === 'aim') {
      // Second frame: the takeout call — heavier weight, straighter line.
      G.power = 0.66; G.curl = 0.12;
      G.aimAngle = Math.atan2(HOUSE.y - 30 - CENTRE_Y, HOUSE.x - 8 - HACK_X);
      G.message = 'Takeout called: hit weight, little curl. Clear the shot stone!';
      banner('Takeout weight', 'Aim, weight and curl set — release when ready', 9999);
    }
  } else if (kind === 'sweep') {
    G.mode = 'sliding'; G.turn = 0; G.thrown = [6, 6];
    placeStone(1, HOUSE.x - 14, HOUSE.y + 22, 0.4);
    placeStone(0, HOUSE.x + 52, HOUSE.y - 34, 1.9);
    placeStone(1, HOUSE.x - 64, HOUSE.y - 48, 2.6);
    placeStone(0, HOUSE.x - 205, HOUSE.y + 70, 0.9);
    placeStone(1, HOUSE.x - 250, HOUSE.y - 92, 3.4);
    const active = placeStone(0, 872, CENTRE_Y - 44, 2.4);
    active.moving = true; active.vx = 168; active.vy = 26; active.spin = 0.55;
    G.sweeping = true;
    // Pre-lay the polished brush trail behind the stone.
    for (let i = 0; i < 90; i++) {
      const t = i / 90;
      const x = 560 + t * 300, y = CENTRE_Y - 118 + t * 66 + Math.sin(t * 9) * 7;
      G.brushTrail.push({ x, y: y - 15, life: 0.35 + t * 0.65, side: -1, angle: 0.21 });
      G.brushTrail.push({ x, y: y + 15, life: 0.35 + t * 0.65, side: 1, angle: 0.21 });
    }
    G.message = 'Sweeping hard — stretching the draw toward the button.';
    banner('Sweep! Sweep!', 'Holding the line as the stone curls toward the house', 9999);
    // Freeze the demo frame: physics would move the stone before capture.
    G.paused = false;
    G.freezeDemo = true;
  } else if (kind === 'end') {
    G.mode = 'endScore'; G.turn = 0; G.thrown = [8, 8];
    G.end = 3; G.score = [6, 3]; G.endScores = [[2, 0], [2, 3], [2, 0]];
    G.nextHammer = 1;
    placeStone(0, HOUSE.x - 10, HOUSE.y - 18, 0.4);
    placeStone(0, HOUSE.x + 40, HOUSE.y + 30, 1.9);
    placeStone(1, HOUSE.x - 72, HOUSE.y + 58, 2.6);
    placeStone(1, HOUSE.x - 210, HOUSE.y - 80, 3.4);
    placeStone(0, HOUSE.x - 160, HOUSE.y + 96, 0.9);
    G.message = 'Ember counts two. Hammer passes to Frost.';
  } else if (kind === 'title') {
    G.mode = 'title'; G.end = 1; G.hammer = 0; G.score = [0, 0]; G.endScores = [];
    placeStone(0, HOUSE.x - 20, HOUSE.y - 24, 0.4);
    placeStone(1, HOUSE.x + 48, HOUSE.y + 36, 1.9);
    placeStone(1, HOUSE.x - 70, HOUSE.y + 44, 2.6);
    placeStone(0, HOUSE.x - 200, HOUSE.y - 70, 0.9);
  }
  say(G.message);
}

const shot = params.get('shot');
if (shot) setupShot(shot);
else { G.mode = 'title'; setupTitleStones(); }
function setupTitleStones() {
  G.end = 1; G.hammer = 0;
  placeStone(0, HOUSE.x - 20, HOUSE.y - 24, 0.4);
  placeStone(1, HOUSE.x + 48, HOUSE.y + 36, 1.9);
  placeStone(1, HOUSE.x - 70, HOUSE.y + 44, 2.6);
  placeStone(0, HOUSE.x - 200, HOUSE.y - 70, 0.9);
  G.message = 'Welcome to the rink. Take the ice when ready.';
}

// In frozen demo scenes, keep rendering (brushes sway) but not physics.
const realUpdate = update;
requestAnimationFrame(function frame(now) {
  if (G.freezeDemo) {
    lastTime = now;
    draw(now / 1000);
    requestAnimationFrame(frame);
  } else {
    realUpdate(now);
    requestAnimationFrame(frame);
  }
});
