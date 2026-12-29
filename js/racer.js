/* Candy racer: limbs pivot where they touch his body; pull one off and it snaps back. Optional webcam hand control
   (browser port of the Python gesture + emotion logic).
   Needs THREE r128 + GLTFLoader on the page.   Racer.mount(element, { model: 'img/racer.glb' })            */
window.Racer = (function () {
  const HAND_LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0';
  const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
  const FACES = { NEUTRAL: 'Face_Neutral', HAPPY: 'Face_Happy', ANGRY: 'Face_Angry', STARTLED: 'Face_Hurt', PROUD: 'Face_Proud', SAD: 'Face_Sad', RESPECTFUL: 'Face_Respect', IDLE: 'Face_Sleepy' };
  const LABEL = { NEUTRAL: 'Watching you', HAPPY: 'Happy', ANGRY: 'Angry', STARTLED: 'Startled', PROUD: 'Proud', SAD: 'Sad', RESPECTFUL: 'Respectful', IDLE: 'Sleepy' };
  // how far the limbs swing for each mood, in radians, turning on their flat face like a doll's joint (+ = forward and up): [arms, legs]
  const POSE = { NEUTRAL: [0, 0], HAPPY: [.35, .1], ANGRY: [-.35, 0], STARTLED: [2.3, .3], PROUD: [2.75, 0], SAD: [-.1, -.1], RESPECTFUL: [1.2, 0], IDLE: [0, 0] };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const LIMBS = ['Arm_Left', 'Arm_Right', 'Leg_Left', 'Leg_Right'];

  const CSS = `
.racer{position:relative;width:100%;height:100%;min-height:260px;overflow:hidden;font-family:'DM Mono',ui-monospace,monospace;color:var(--ink,#ddeeff)}
.racer canvas.racer-gl{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y;outline:none}
.racer-bar{position:absolute;left:16px;right:16px;bottom:14px;display:flex;align-items:flex-end;justify-content:space-between;gap:14px;pointer-events:none}
.racer-hint{font-size:11px;line-height:1.6;color:var(--racer-muted,#8aa4c8);max-width:36ch}
.racer-btn{pointer-events:auto;flex-shrink:0;font:inherit;font-size:11px;padding:10px 16px;min-height:40px;color:var(--accent2,#80c8ff);background:rgba(61,155,255,.12);border:1px solid rgba(61,155,255,.4);cursor:inherit;transition:background .2s}
.racer-btn:hover{background:rgba(61,155,255,.25)}
.racer-btn:focus-visible{outline:2px solid var(--accent2,#80c8ff);outline-offset:3px}
.racer-badge{position:absolute;left:16px;top:16px;font-size:11px;padding:5px 11px;color:#ffc9e4;background:rgba(236,79,174,.16);border:1px solid rgba(236,79,174,.5)}
html.light .racer-badge{color:#9c1f68}
.racer-cam{position:absolute;right:16px;top:16px;width:132px;aspect-ratio:4/3;border:1px solid rgba(61,155,255,.4);background:#02060e;display:none}
.racer-cam.on{display:block}
.racer-cam video,.racer-cam canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transform:scaleX(-1)}
html.light .racer{--racer-muted:#4c5870}
@media(max-width:520px){.racer-cam{width:92px;right:10px;top:10px}}`;

  // ── gesture logic: same rules and thresholds as the Python version. Points are [x, y] in pixels, frame already mirrored.
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function extended(p, mcp, pip, tip) {
    const v1 = [p[mcp][0] - p[pip][0], p[mcp][1] - p[pip][1]], v2 = [p[tip][0] - p[pip][0], p[tip][1] - p[pip][1]], den = Math.hypot(...v1) * Math.hypot(...v2);
    if (!den) return false; const ang = Math.acos(clamp((v1[0] * v2[0] + v1[1] * v2[1]) / den, -1, 1)) * 180 / Math.PI;
    return ang > 155 && dist(p[0], p[tip]) > 1.1 * dist(p[0], p[pip]);
  }
  const fingers = p => [extended(p, 5, 6, 8), extended(p, 9, 10, 12), extended(p, 13, 14, 16), extended(p, 17, 18, 20)];
  function fingerHeart(p, f, s) {
    const gap = Math.min(dist(p[3], p[6]), dist(p[3], p[7]), dist(p[4], p[6]), dist(p[4], p[7])), len = dist(p[5], p[6]) + dist(p[6], p[7]) + dist(p[7], p[8]);
    return !!len && (gap < s * .35 || dist(p[4], p[8]) < s * .45) && !(f[1] || f[2] || f[3]) && dist(p[5], p[8]) / len > .7 && dist(p[4], p[5]) > s * .6;
  }
  const ily = (p, f, s) => f[0] && !f[1] && !f[2] && f[3] && dist(p[4], p[5]) > s * .7 && dist(p[4], p[9]) > s * .95;
  function twoHandHeart(a, b) {
    const s = (dist(a[0], a[9]) + dist(b[0], b[9])) / 2;
    return dist(a[4], b[4]) < s * .5 && dist(a[8], b[8]) < s * .5 && (a[4][1] + b[4][1]) / 2 - (a[8][1] + b[8][1]) / 2 > s * .35 && dist(a[0], b[0]) > s * .8;
  }
  function thumb(p, f, s) {
    if (f.some(Boolean)) return null; const len = dist(p[2], p[3]) + dist(p[3], p[4]); if (!len || dist(p[2], p[4]) / len < .75) return null;
    const dx = p[4][0] - p[2][0], dy = p[4][1] - p[2][1]; if (Math.abs(dy) < Math.max(s * .45, Math.abs(dx)) || dist(p[4], p[9]) < s * .6) return null;
    return dy < 0 ? 'UP' : 'DOWN';
  }
  const upright = p => { const s = dist(p[0], p[9]); return p[0][1] - p[12][1] > s * .75 && Math.abs(p[0][0] - p[12][0]) < s * 1.2; };
  function Reader() {                                          // keeps the short histories (approaching palm) and the emotion timers
    const HOLD = .25, STAY = 1.2; let wai = [], waiUntil = 0, palms = {}, emotion = 'NEUTRAL', cand = 'NEUTRAL', since = 0, until = 0, name = '';
    function isWai(h, now) {
      if (h.length === 2 && upright(h[0]) && upright(h[1])) {
        const [a, b] = h, s = (dist(a[0], a[9]) + dist(b[0], b[9])) / 2; if (s < 1) return false;
        const palm = dist(a[9], b[9]) / s, tips = dist(a[12], b[12]) / s; wai.push([now, palm]); while (now - wai[0][0] > .6) wai.shift();
        if ((palm < .65 && tips < .75) || (palm < .9 && tips < .95 && Math.max(...wai.map(w => w[1])) - palm > .16)) { waiUntil = now + .8; return true; }
      } else wai = [];
      if (h.length === 1 && now < waiUntil && upright(h[0])) return true;
      if (!h.length) waiUntil = 0; return false;
    }
    function approaching(h, sides, now) {
      const on = new Set(); let hit = false;
      h.forEach((p, i) => { if (!fingers(p).every(Boolean)) return; const k = sides[i] || i; on.add(k); const s = dist(p[0], p[9]), q = palms[k] = palms[k] || []; q.push([now, s]); while (now - q[0][0] > .65) q.shift(); if (now - q[0][0] > .18 && s > q[0][1] * 1.25) hit = true; });
      for (const k in palms) if (!on.has(k) && !on.has(+k)) delete palms[k]; return hit;
    }
    function gesture(h, sides, now) {
      const w = isWai(h, now); if (!h.length) { palms = {}; return ['IDLE', 'No hand']; }
      const near = approaching(h, sides, now);
      if (h.length === 2 && twoHandHeart(h[0], h[1])) return ['HAPPY', 'Two-handed heart'];
      if (w) return ['RESPECTFUL', ''];                       // works, but no gesture name shown on screen
      for (const p of h) { const f = fingers(p), s = dist(p[0], p[9]);
        if (ily(p, f, s)) return ['HAPPY', 'I love you']; if (fingerHeart(p, f, s)) return ['HAPPY', 'Finger heart'];
        if (!f[0] && f[1] && !f[2] && !f[3]) return ['ANGRY', 'Rude!']; const d = thumb(p, f, s); if (d) return d === 'UP' ? ['PROUD', 'Thumbs up'] : ['SAD', 'Thumbs down']; }
      return near ? ['STARTLED', 'Approaching palm'] : ['NEUTRAL', ''];
    }
    return function (h, sides, now) {
      const [det, g] = gesture(h, sides, now); if (det !== cand) { cand = det; since = now; }
      if (cand !== 'NEUTRAL' && cand !== 'IDLE') { if (now - since >= (cand === 'STARTLED' ? 0 : HOLD)) { emotion = cand; name = g; until = now + STAY; } }
      else if (now >= until) { emotion = cand; name = g; }
      return { emotion, gesture: name };
    };
  }

  function mount(el, opt) {
    const T = window.THREE; opt = opt || {};
    if (!T || !T.GLTFLoader) { console.error('Racer: load three.js r128 and GLTFLoader first'); return null; }
    if (!document.getElementById('racer-css')) { const s = document.createElement('style'); s.id = 'racer-css'; s.textContent = CSS; document.head.appendChild(s); }

    const DRAG = 'Pull an arm or a leg off. Drag him to spin, tap him to annoy him.', SHOW = 'Try a heart, a thumbs up or a thumbs down. Video stays on your device.';
    const box = document.createElement('div'); box.className = 'racer';
    box.innerHTML = `<canvas class="racer-gl" role="img" aria-label="Interactive 3D candy racer character"></canvas>
      <div class="racer-cam"><video muted playsinline></video><canvas></canvas></div>
      ${opt.badge ? '<p class="racer-badge"></p>' : ''}<div class="racer-bar"><p class="racer-hint" aria-live="polite">${DRAG}</p><button class="racer-btn" type="button">Use my hand</button></div>`;
    el.appendChild(box); if (opt.badge) box.querySelector('.racer-badge').textContent = opt.badge;
    const cv = box.querySelector('.racer-gl'), hint = box.querySelector('.racer-hint'), btn = box.querySelector('.racer-btn');
    const camBox = box.querySelector('.racer-cam'), video = camBox.querySelector('video'), dots = camBox.querySelector('canvas');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches ? .25 : 1;

    const r = new T.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); r.outputEncoding = T.sRGBEncoding;
    const sc = new T.Scene(), cam = new T.PerspectiveCamera(28, 1, .1, 60);
    // soft-box studio, only used for reflections on the candy
    (function () {
      const s = new T.Scene(); s.background = new T.Color(0x18243c);
      const slab = (x, y, z, w, h, v, c) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(v), side: T.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
      slab(-4, 5, 5, 4, 3, 7, 0xffffff); slab(6, 2, 3, 2, 5, 3, 0xbcd8ff); slab(0, 7, -2, 7, 3, 4, 0xffffff); slab(-6, 0, -3, 2, 6, 3, 0x5aa2ff); slab(0, -6, 2, 8, 5, .8, 0xff9ccf);
      const p = new T.PMREMGenerator(r); sc.environment = p.fromScene(s, .02).texture; p.dispose();
    })();
    sc.add(new T.HemisphereLight(0xffffff, 0x8a5a78, .3));
    const key = new T.DirectionalLight(0xffffff, .58); key.position.set(-3, 5, 6); sc.add(key);

    const root = new T.Group(); sc.add(root);
    let head = null, limbs = [], faces = {}, face = 'NEUTRAL', wantFace = 'NEUTRAL', swap = 1;
    const loader = new T.GLTFLoader(), ready = g => {
      root.add(g.scene); head = g.scene.getObjectByName('Head');
      g.scene.traverse(o => { if (!o.isMesh) return; o.material.envMapIntensity = o.material.name === 'Visor' ? .7 : .42; if (o.material.name === 'Glare') o.material.depthWrite = false; });
      for (const k in FACES) { const f = faces[k] = g.scene.getObjectByName(FACES[k]); f.material = new T.MeshBasicMaterial({ color: new T.Color(0xffeaf4).convertSRGBToLinear() }); f.visible = k === face; }
      LIMBS.forEach((n, i) => { const o = g.scene.getObjectByName(n), anchor = o.position.clone(), geo = o.geometry || o.children[0].geometry; geo.computeBoundingBox();   // origin = middle of the flat face
        const mid = geo.boundingBox.getCenter(new T.Vector3()), n0 = anchor.clone().normalize();
        limbs.push({ o, anchor, n: n0, mid, hang: mid.clone().addScaledVector(n0, -mid.dot(n0)).normalize(), arm: i < 2, side: i % 2 ? 1 : -1, ph: i * 1.7, off: new T.Vector3(), vel: new T.Vector3(), q: new T.Quaternion(), ang: 0, angV: 0, pop: 0, out: false }); });
      api.ready = true; if (opt.onReady) opt.onReady(api);
    };
    if (opt.data) loader.parse(opt.data, '', ready, console.error);
    else loader.load(opt.model || 'img/racer.glb', ready, undefined, () => { hint.textContent = 'Could not load the racer model.'; });

    // ── pointer
    const qq = new T.Quaternion(), ray = new T.Raycaster(), ndc = new T.Vector2(), v = new T.Vector3(), plane = new T.Plane(), camDir = new T.Vector3(), hitPt = new T.Vector3();
    const look = { x: 0, y: 0, at: -1e9 }, drag = { limb: null, off: new T.Vector3(), target: new T.Vector3(), spin: false, moved: 0, lx: 0 };
    let spin = 0, spinV = 0, spinIdle = 9, angryT = 0, joyT = 0, returning = null;
    const setNdc = (x, y) => { const b = cv.getBoundingClientRect(); ndc.set((x - b.left) / b.width * 2 - 1, 1 - (y - b.top) / b.height * 2); ray.setFromCamera(ndc, cam); };
    const mid = (l, t) => head.localToWorld(t.copy(l.mid).applyQuaternion(l.q).add(l.anchor).add(l.off));   // middle of a limb, world space
    function pick(x, y) {                                    // generous spheres so small screens can still grab a limb
      if (!head) return null; setNdc(x, y); let best = null, bd = 1e9;
      const s = new T.Sphere();
      limbs.forEach(l => { s.set(mid(l, v).clone(), l.arm ? .42 : .46); if (ray.ray.intersectSphere(s, hitPt)) { const d = hitPt.distanceTo(cam.position); if (d < bd) { bd = d; best = l; } } });
      s.set(head.getWorldPosition(v).clone(), 1.02); if (ray.ray.intersectSphere(s, hitPt) && hitPt.distanceTo(cam.position) < bd - .5) best = 'head';
      return best;
    }
    const onPlane = l => { cam.getWorldDirection(camDir); plane.setFromNormalAndCoplanarPoint(camDir, head.localToWorld(v.copy(l.anchor))); return ray.ray.intersectPlane(plane, hitPt); };
    const siteCur = document.getElementById('cur'), native = getComputedStyle(document.body).cursor !== 'none';
    const hover = on => { if (native) cv.style.cursor = on ? (drag.limb || drag.spin ? 'grabbing' : 'grab') : ''; else if (siteCur) siteCur.classList.toggle('hov', !!on); };

    function down(e) {
      if (e.button) return; const h = pick(e.clientX, e.clientY); if (!h) return;
      try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      if (h === 'head') { drag.spin = true; drag.moved = 0; drag.lx = e.clientX; }
      else { drag.limb = h; const p = onPlane(h); mid(h, drag.target); drag.off.copy(drag.target).sub(p || drag.target); if (returning === h) returning = null; }
      hover(true);
    }
    function move(e) {
      const b = cv.getBoundingClientRect();
      if (e.pointerType !== 'touch' || drag.limb) { look.x = clamp((e.clientX - b.left - b.width / 2) / Math.max(b.width, 500) * 2, -1, 1); look.y = clamp(-(e.clientY - b.top - b.height / 2) / Math.max(b.height, 400) * 2, -1, 1); look.at = performance.now(); }
      if (drag.limb) { setNdc(e.clientX, e.clientY); const p = onPlane(drag.limb); if (p) drag.target.copy(p).add(drag.off); }
      else if (drag.spin) { const dx = e.clientX - drag.lx; drag.lx = e.clientX; drag.moved += Math.abs(dx); if (drag.moved > 5) { spin += dx * .011; spinV = dx * .6; spinIdle = 0; } }
      else if (e.target === cv) hover(pick(e.clientX, e.clientY));
    }
    function up(e) {
      if (drag.limb) { if (drag.limb.out) returning = drag.limb; drag.limb = null; }
      if (drag.spin) { drag.spin = false; if (drag.moved <= 5 && e.type === 'pointerup') angryT = 1.4; }
      hover(false);
    }
    const block = e => { if (e.touches.length === 1 && pick(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault(); };   // grabbing him must not scroll the page
    cv.addEventListener('pointerdown', down); addEventListener('pointermove', move, { passive: true }); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    cv.addEventListener('touchstart', block, { passive: false }); cv.addEventListener('pointerleave', () => { if (!drag.limb && !drag.spin) hover(false); });

    // ── simulation
    let t = 0, panic = 0, hop = 0, hopV = 0, yaw = 0, pitch = 0, roll = 0; const lean = new T.Vector3(), goal = new T.Vector3(), out = new T.Vector3();
    function step(dt) {
      t += dt; const g = drag.limb, busy = g && g.out ? g : returning, far = busy ? busy.off.length() : 0;
      panic += ((busy ? 1 : 0) - panic) * Math.min(1, dt * 6);
      if (returning && far < .05 && returning.vel.length() < 1.6) { returning.off.set(0, 0, 0); returning.vel.set(0, 0, 0); returning.out = false; returning.pop = 1; returning = null; hopV = 1.3 * calm; joyT = 1.6; }   // click, magnet catches

      const pose = busy ? POSE.NEUTRAL : POSE[face] || POSE.NEUTRAL; head.updateMatrixWorld();
      for (const l of limbs) {
        let want, k = 90, c = 11;
        if (l === g) {
          goal.copy(drag.target); const rad = Math.hypot(goal.x - root.position.x, goal.y - root.position.y); if (l.out && rad < 1.35) goal.z = Math.max(goal.z, Math.sqrt(1.9 - rad * rad) + .25);   // pass in front of him, not through him
          head.worldToLocal(goal).sub(l.anchor); out.copy(l.mid).applyQuaternion(l.q); const tug = v.copy(goal).sub(out).length();                          // goal = where the pointer wants the middle of the limb
          v.copy(goal).addScaledVector(l.n, -goal.dot(l.n)); want = l.ang;
          if (!l.out && v.length() > .12) { v.normalize(); want = Math.atan2(out.copy(l.hang).cross(v).dot(l.n), l.hang.dot(v)); want = l.ang + Math.atan2(Math.sin(want - l.ang), Math.cos(want - l.ang)); }
          if (!l.out && tug > .34) l.out = true;                // small tug = turns on its flat face, bigger tug = pops off
          if (l.out) { out.copy(l.mid).applyQuaternion(l.q); goal.sub(out); const d = goal.length(), m = 2.1; if (d > 1e-3) goal.multiplyScalar(m * (1 - Math.exp(-d / m * 1.2)) / d); l.vel.copy(goal).sub(l.off).multiplyScalar(20); l.off.addScaledVector(l.vel, dt); }
          k = 160; c = 18;
        } else {
          l.vel.addScaledVector(l.off, -150 * dt).multiplyScalar(Math.exp(-13 * dt)); l.off.addScaledVector(l.vel, dt);
          v.copy(l.anchor).add(l.off); if (v.lengthSq() < .955) l.off.copy(v.setLength(.978)).sub(l.anchor);                                       // slides over the shell on the way home
          const w = l === returning ? 0 : panic * calm;
          want = -l.side * (l.arm ? pose[0] : pose[1]) + Math.sin(t * 1.5 + l.ph) * .05 * calm + Math.sin(t * 7 + l.ph) * (l.arm ? .16 : .08) * w;
          l.ang = Math.atan2(Math.sin(l.ang), Math.cos(l.ang));   // light wiggle only
        }
        l.angV += ((want - l.ang) * k - l.angV * c * 1.4) * dt; l.ang += l.angV * dt; l.pop *= Math.exp(-dt * 7);
        l.o.position.copy(l.anchor).add(l.off); l.q.setFromUnitVectors(l.n, v.copy(l.anchor).add(l.off).normalize()).multiply(qq.setFromAxisAngle(l.n, l.ang)); l.o.quaternion.copy(l.q);   // flat side always faces him
        l.o.scale.setScalar(1 + l.pop * .1 * Math.sin(l.pop * 9));
      }
      // body leans a little toward whatever is being pulled
      goal.set(0, 0, 0); if (busy) goal.copy(busy.off).multiplyScalar(g ? .07 : .02); goal.z = 0; lean.lerp(goal, Math.min(1, dt * 9));
      hopV += (-hop * 160 - hopV * 9) * dt; hop += hopV * dt;
      head.position.set(lean.x, lean.y + hop + Math.sin(t * 1.5) * .025 * calm, 0);

      if (!drag.spin) { spinIdle += dt; spin += spinV * dt; spinV *= Math.exp(-dt * 3); if (spinIdle > 1.3) { const near = Math.round(spin / 6.28318) * 6.28318; spin += (near - spin) * Math.min(1, dt * 5); } }
      const now = performance.now(), hs = hands.stream && hands.lm || now - hands.at < 700 ? hands.state : null;
      let ly, lp, q;
      if (hs) { ly = hs.yaw; lp = hs.pitch; q = 7; }             // hand: yaw +-15 deg, pitch +-5 deg, like the servos
      else if (now - look.at < 4000) { ly = look.x * .5; lp = -look.y * .28; q = 7; }
      else { ly = Math.sin(t * .6) * .2 * calm; lp = Math.sin(t * .43) * .06 * calm; q = 3; }
      const bow = face === 'RESPECTFUL' ? .42 : face === 'SAD' ? .16 : face === 'PROUD' ? -.12 : face === 'IDLE' ? .12 : 0, shake = face === 'ANGRY' && !busy ? Math.sin(t * 30) * .03 * calm : 0;
      yaw += (ly - yaw) * Math.min(1, dt * q); pitch += (lp + bow - pitch) * Math.min(1, dt * q); roll += (-lean.x * .5 - roll) * Math.min(1, dt * 7);
      head.rotation.set(pitch, yaw + spin + shake, roll);

      angryT -= dt; joyT -= dt; wantFace = busy ? 'STARTLED' : angryT > 0 ? 'ANGRY' : joyT > 0 ? 'HAPPY' : hs ? hs.emotion : 'NEUTRAL';
      if (wantFace !== face) { swap -= dt * 16; if (swap <= .08) { faces[face].visible = false; face = wantFace; faces[face].visible = true; } } else swap = Math.min(1, swap + dt * 9);   // blink between faces
      swap = clamp(swap, .08, 1); faces[face].scale.y = swap;
    }

    // ── webcam hand control (nothing loads until the button is pressed; frames never leave the browser)
    const hands = { on: false, state: null, read: null, at: -1e9, seenAt: 0, lm: null, vt: -1, stream: null, last: '' };
    async function handsOn() {
      if (hands.on) return handsOff(); hands.on = true; btn.disabled = true; btn.textContent = 'Starting…';
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw { name: 'NoCamera' };
        hint.textContent = 'Asking for your camera…';
        const st = hands.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
        video.srcObject = st; await video.play(); hint.textContent = 'Loading hand tracking…';
        if (!hands.lm) {
          const m = await import(opt.handLib ? opt.handLib + '/vision_bundle.mjs' : HAND_LIB + '/vision_bundle.mjs');
          const fs = await m.FilesetResolver.forVisionTasks((opt.handLib || HAND_LIB) + '/wasm');
          const make = d => m.HandLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: opt.handModel || HAND_MODEL, delegate: d }, runningMode: 'VIDEO', numHands: 2 });
          hands.lm = await make('GPU').catch(() => make('CPU'));
        }
        camBox.classList.add('on'); btn.textContent = 'Stop camera'; hands.read = Reader(); hint.textContent = SHOW;
      } catch (e) {
        console.warn('Racer camera:', e); handsOff();
        hint.textContent = e && e.name === 'NotAllowedError' ? 'Camera is blocked. Allow it in your browser, or just drag him.' : e && /NoCamera|NotFound/.test(e.name) ? 'No camera found here. You can still drag him.' : 'Hand tracking could not start. You can still drag him.';
      }
      btn.disabled = false;
    }
    function handsOff() { hands.on = false; hands.state = null; hands.last = ''; if (hands.stream) hands.stream.getTracks().forEach(k => k.stop()); hands.stream = null; video.srcObject = null; camBox.classList.remove('on'); btn.textContent = 'Use my hand'; hint.textContent = DRAG; }
    btn.addEventListener('click', handsOn);
    function feed(list, sides, w, h, now) {                   // one frame of landmarks, exactly what the Python loop does per frame
      const pts = list.map(lm => lm.map(p => [(1 - p.x) * w, p.y * h])); hands.read = hands.read || Reader(); hands.at = performance.now();
      const r = hands.read(pts, sides, now), s = hands.state = hands.state || { yaw: 0, pitch: 0 }; Object.assign(s, r);
      if (pts.length) { const p = pts.reduce((a, b) => dist(b[0], b[9]) > dist(a[0], a[9]) ? b : a); hands.seenAt = now;
        s.yaw = (clamp(p[9][0] / w, 0, 1) * 30 - 15) * Math.PI / 180; s.pitch = (clamp(p[9][1] / h, 0, 1) * 10 - 5) * Math.PI / 180; }
      else if (now - hands.seenAt > .8) { s.yaw = 0; s.pitch = 0; }
      const msg = s.emotion === 'NEUTRAL' || s.emotion === 'IDLE' ? SHOW : LABEL[s.emotion] + (s.gesture ? ' (' + s.gesture.toLowerCase() + ')' : ''); if (msg !== hands.last) hint.textContent = hands.last = msg;
    }
    function track() {
      if (!hands.on || !hands.lm || !hands.stream || video.readyState < 2 || video.currentTime === hands.vt) return; hands.vt = video.currentTime;
      const t0 = performance.now(), res = hands.lm.detectForVideo(video, t0), list = res.landmarks || [], w = dots.width = video.videoWidth, h = dots.height = video.videoHeight, c = dots.getContext('2d');
      feed(list, (res.handedness || []).map(x => x[0].categoryName), w, h, t0 / 1000); c.fillStyle = '#ff7cc4'; list.forEach(lm => lm.forEach(p => { c.beginPath(); c.arc(p.x * w, p.y * h, w / 60, 0, 7); c.fill(); }));
    }

    // ── loop: only runs while visible
    let W = 0, H = 0, prev = 0, seen = true, dead = false, raf = 0;
    function fit() { const w = box.clientWidth, h = box.clientHeight; if (!w || !h || (w === W && h === H)) return; W = w; H = h; r.setSize(w, h, false); cam.aspect = w / h;
      const half = Math.tan(cam.fov * Math.PI / 360), z = Math.max(2.2 / half, 2.15 / (half * cam.aspect)); cam.position.set(0, .3, z); cam.lookAt(0, -.42, 0); cam.updateProjectionMatrix(); }
    function frame(now) {
      raf = 0; if (dead || !seen) return; raf = requestAnimationFrame(frame); fit(); if (!W || !box.offsetParent && getComputedStyle(box).position !== 'fixed') { prev = now; return; }
      let dt = Math.min((now - prev) / 1000, .05); prev = now; track();
      if (head) { const n = Math.max(1, Math.ceil(dt / .009)); for (let i = 0; i < n; i++) step(dt / n); r.render(sc, cam); }
    }
    const wake = () => { if (!raf && !dead) { prev = performance.now(); raf = requestAnimationFrame(frame); } };
    const io = new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; if (seen) wake(); else if (hands.on && !btn.disabled) handsOff(); });   // leaving the page section also turns the camera off
    io.observe(box); wake();

    const api = { ready: false, _force(e) { if (hands.state) hands.state.emotion = e; }, feedHand: feed, get state() { return { face, panic, limbs: limbs.map(l => ({ off: l.off.length(), ang: l.ang, out: l.out })), yaw, pitch, spin, hands: hands.on }; },
      screen(i) { const p = mid(limbs[i], new T.Vector3()).project(cam), b = cv.getBoundingClientRect(); return [b.left + (p.x + 1) / 2 * b.width, b.top + (1 - p.y) / 2 * b.height]; },
      stopCamera: handsOff, destroy() { dead = true; handsOff(); io.disconnect(); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); r.dispose(); box.remove(); } };
    return api;
  }
  return { mount, Reader, _g: { fingers, fingerHeart, ily, twoHandHeart, thumb, upright } };
})();
