// Third-person locomotion with weight, in the style of open-world action games: the character
// is never moved sideways, it turns toward the input and runs along its own facing, so
// direction changes become arcs and hard reversals become a planted pivot.
//
//   gaits      walk (hold Alt), jog (default), sprint (Shift)
//   momentum   separate accel / decel rates; sprint builds up slower than a jog
//   turning    turn rate falls with speed (snappy on the spot, wide arcs at a sprint);
//              a reversal above 3 m/s triggers a short pivot that bleeds speed
//   lean       the whole body banks into turns and pitches with acceleration; a pivot group
//              under the player carries it
//   stride     the locomotion clips (Walk / Run / Sprint) are phase-locked: each is measured
//              at startup for the phase where the left foot leads, all play from one shared
//              phase and are blended by speed, so in-between speeds neither slide nor
//              double-step
//   stop       letting go of the keys from a run plays a planted run-to-stop (Mixamo build)
//   jump       the jump clip's airborne frames are stretched over the physics flight, then it
//              plays its landing out; standing and running jumps use different clips
//   head look  spine, neck and head turn toward where the camera points (clamped, fades out
//              at a sprint and when the camera looks at the character's face)
//
// Works with the Mixamo clip set (tools/mixamo.mjs) and falls back to the Soldier's
// Idle / Walk / Run, where stop and jump are procedural only.
import * as THREE from 'three';

// gait speeds (m/s) and, per clip, the ground speed it shows at timeScale 1 (tuned
// in-game: the planted foot's world speed is ~0 at these, checked at each gait)
const SETS = {
  mixamo: { gait: { walk: 1.55, jog: 3.9, sprint: 6.3 }, clips: [['Walk', 1.5], ['Run', 4.1], ['Sprint', 5.0]] },
  soldier: { gait: { walk: 1.75, jog: 3.9, sprint: 6.8 }, clips: [['Walk', 1.7], ['Run', 5.2]] },
};
export const GAIT = { walk: 1.55, jog: 3.9, sprint: 6.3 };   // updated by createLocomotion

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** Critically damped spring: s = { x, v }, w = stiffness (rad/s). */
function spring(s, target, w, dt) {
  s.v += (w * w * (target - s.x) - 2 * w * s.v) * dt;
  s.x += s.v * dt;
  return s.x;
}

/**
 * @param {object} o
 * @param {THREE.Object3D} o.person   positioned / yawed by the game
 * @param {THREE.Object3D} o.lean     child of person, parent of the body: banks and pitches
 * @param {THREE.Object3D} o.body     the skinned character
 * @param {Record<string, THREE.AnimationAction>} o.anim   every clip, all playing (weight 0 but Idle)
 * @param {THREE.AnimationMixer} o.mixer
 * @param {(x:number, z:number, r:number) => boolean} o.blocked
 * @param {(impact:number) => void} [o.onLand]
 */
export function createLocomotion({ person, lean, body, anim, mixer, blocked, onLand }) {
  const set = anim.Sprint ? SETS.mixamo : SETS.soldier;
  Object.assign(GAIT, set.gait);
  const LOCO = set.clips.filter(([n]) => anim[n]).map(([name, v]) => ({ name, v, dur: anim[name].getClip().duration, off: 0 }));
  const hips = findHips();
  const standY = hipY('Idle', 0);
  // airborne windows first: they are read from the hips before those are clamped below
  const JUMP = {};
  for (const n of ['JumpUp', 'RunJump']) if (anim[n]) JUMP[n] = airWindow(n);
  // a jump clip that ends in the air (JumpUp) borrows the touch-down half of the Land clip
  const LAND = anim.Land ? airWindow('Land') : null;
  // one-shots: hips may only go DOWN from standing (crouch on take-off / landing keeps the feet
  // planted); upward motion is the physics' job, or the jump would be twice as high
  for (const n of ['JumpUp', 'RunJump', 'Land', 'Stop', 'Fall']) if (anim[n]) clampHips(n, standY);
  calibrate();
  for (const c of LOCO) anim[c.name].timeScale = 0;   // driven by hand from the shared phase
  for (const n of ['JumpUp', 'RunJump', 'Stop', 'Land']) if (anim[n]) { anim[n].timeScale = 0; anim[n].setLoop(THREE.LoopOnce); anim[n].clampWhenFinished = true; }
  const weighted = Object.keys(anim);

  const st = {
    phase: 0, pivot: 0, jumpCool: 0, air: 0, airT: 0, airDur: 0.6, omega: 0, accel: 0,
    roll: { x: 0, v: 0 }, pitch: { x: 0, v: 0 }, look: { x: 0, v: 0 },
    w: Object.fromEntries(weighted.map((n) => [n, n === 'Idle' ? 1 : 0])),
    jump: null,       // { name, t, landed, after }
    stop: null,       // { t }
    landed: 0,
  };
  const bones = ['Spine2', 'Neck', 'Head'].map((n) => body.getObjectByName(n)).filter(Boolean);
  const LOOK_SHARE = [0.3, 0.3, 0.4];
  const qp = new THREE.Quaternion(), qr = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);

  // ---------------------------------------------------------------- clip analysis
  function findHips() {
    for (const n in anim) {
      const t = anim[n].getClip().tracks.find((k) => k.name.endsWith('.position'));
      if (t) return t.name;
    }
    return null;
  }
  function hipTrack(name) { return anim[name]?.getClip().tracks.find((k) => k.name === hips); }
  function hipY(name, i) { const t = hipTrack(name); return t ? t.values[i * 3 + 1] : 0; }
  function clampHips(name, top) {
    const t = hipTrack(name);
    if (!t) return;
    for (let i = 1; i < t.values.length; i += 3) t.values[i] = Math.min(t.values[i], top);
  }
  /** Airborne part of a jump clip: where the (unclamped) hips are clearly above standing. */
  function airWindow(name) {
    const t = hipTrack(name), dur = anim[name].getClip().duration;
    if (!t) return { t0: dur * 0.3, t1: dur * 0.7, dur };
    let t0 = null, t1 = null;
    for (let i = 0; i < t.times.length; i++) {
      const y = t.values[i * 3 + 1];
      if (y > standY + 0.08) { if (t0 === null) t0 = t.times[i]; t1 = t.times[i]; }
    }
    return { t0: t0 ?? dur * 0.3, t1: t1 ?? dur * 0.7, dur };
  }
  /** Phase at which each locomotion clip has the left foot furthest forward. */
  function calibrate() {
    const lf = body.getObjectByName('LeftFoot'), rf = body.getObjectByName('RightFoot');
    if (!lf || !rf) return;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    for (const c of LOCO) {
      let best = -Infinity;
      for (let i = 0; i < 48; i++) {
        const p = i / 48;
        for (const n in anim) anim[n].setEffectiveWeight(n === c.name ? 1 : 0);
        anim[c.name].time = p * c.dur;
        mixer.update(0);
        person.updateMatrixWorld(true);
        person.worldToLocal(lf.getWorldPosition(a));
        person.worldToLocal(rf.getWorldPosition(b));
        if (a.z - b.z > best) { best = a.z - b.z; c.off = p; }
      }
    }
    for (const n in anim) anim[n].setEffectiveWeight(n === 'Idle' ? 1 : 0);
  }

  // ---------------------------------------------------------------- physics
  /**
   * @param {number} dt
   * @param {object} p  the game's player state { x, z, y, vy, heading, speed }
   * @param {{ fwd:number, side:number, gait:'walk'|'jog'|'sprint', jump:boolean, camYaw:number }} input
   */
  function update(dt, p, input) {
    const grounded = p.y === 0;
    st.jumpCool -= dt;

    let want = 0, hd = p.heading;
    if (input.fwd || input.side) {
      const y = input.camYaw;
      const vx = -Math.sin(y) * input.fwd + Math.cos(y) * input.side;
      const vz = -Math.cos(y) * input.fwd - Math.sin(y) * input.side;
      hd = Math.atan2(vx, vz);
      want = GAIT[input.gait];
    }

    // turning: fast on the spot, wide at speed; pivot on a hard reversal
    const d = wrap(hd - p.heading);
    if (grounded && want && Math.abs(d) > 2.3 && p.speed > 3 && st.pivot <= 0) st.pivot = 0.3;
    st.pivot -= dt;
    let maxTurn = grounded ? lerp(12, 4.2, clamp(p.speed / GAIT.sprint)) : 1.8;
    if (st.pivot > 0) maxTurn = 15;
    const turn = want ? clamp(d, -maxTurn * dt, maxTurn * dt) : 0;
    p.heading = wrap(p.heading + turn);
    st.omega = turn / Math.max(dt, 1e-4);

    // run-to-stop: keys released at a run
    if (grounded && !want && p.speed > 3.2 && !st.stop && anim.Stop) st.stop = { t: 0 };
    if (st.stop && (want || !grounded)) st.stop = null;

    // speed: only accelerate as far as the body faces where it wants to go
    const prev = p.speed;
    if (grounded) {
      let target = want * (0.2 + 0.8 * Math.max(0, Math.cos(d)));
      if (st.pivot > 0) target = Math.min(target, 1.2);
      let rate = target > p.speed ? (input.gait === 'sprint' ? 5.5 : 8) : (st.pivot > 0 ? 22 : want ? 9 : 10.5);
      if (st.stop) rate = 8;       // the clip's planted feet need a touch more slide
      if (st.jump?.landed) rate *= 0.4;   // keep momentum through the landing
      p.speed += clamp(target - p.speed, -rate * dt, rate * dt);
    }
    st.accel = (p.speed - prev) / Math.max(dt, 1e-4);

    // move along the facing, sliding along walls
    const step = p.speed * dt;
    const nx = p.x + Math.sin(p.heading) * step, nz = p.z + Math.cos(p.heading) * step;
    const R = 0.42;
    if (!blocked(nx, nz, R)) { p.x = nx; p.z = nz; }
    else if (!blocked(nx, p.z, R)) { p.x = nx; p.speed *= 1 - dt * 3; }
    else if (!blocked(p.x, nz, R)) { p.z = nz; p.speed *= 1 - dt * 3; }
    else p.speed = 0;

    // jump / gravity
    if (input.jump && grounded && st.jumpCool <= 0) {
      p.vy = 5.6 + p.speed * 0.06;
      st.jumpCool = 0.45;
      st.airT = 0;
      st.airDur = 2 * p.vy / 18;
      st.stop = null;
      const name = p.speed > 2.4 && JUMP.RunJump ? 'RunJump' : JUMP.JumpUp ? 'JumpUp' : null;
      st.jump = name ? { name, landed: false, after: 0 } : null;
    }
    const wasAir = p.y > 0;
    const vyBefore = p.vy;
    p.vy -= 18 * dt;
    p.y = Math.max(0, p.y + p.vy * dt);
    if (p.y === 0) p.vy = 0; else st.airT += dt;
    if (wasAir && p.y === 0) {
      const impact = -vyBefore;
      st.landed = impact;
      st.pitch.v += impact * (st.jump ? 0.05 : 0.12);
      if (impact > 9) p.speed *= 0.55;
      if (st.jump) st.jump.landed = true;
      onLand?.(impact);
    }
    st.landed = Math.max(0, st.landed - dt * 30);

    animate(dt, p, input.camYaw);
  }

  // ---------------------------------------------------------------- animation
  /** Blend, stride, one-shots, lean and head look. Also used on the start screen (speed 0). */
  function animate(dt, p, camYaw) {
    const sp = p.speed;
    const airborne = p.y > 0;
    st.air += ((airborne ? 1 : 0) - st.air) * Math.min(1, dt * 10);

    // locomotion weights: piecewise linear over the clips' speeds
    const target = Object.fromEntries(weighted.map((n) => [n, 0]));
    const move = clamp(sp / 0.6);
    let lo = 0;
    while (lo < LOCO.length - 2 && sp > LOCO[lo + 1].v) lo++;
    const hi = Math.min(LOCO.length - 1, lo + 1);
    const f = hi === lo ? 0 : clamp((sp - LOCO[lo].v) / (LOCO[hi].v - LOCO[lo].v));
    target[LOCO[lo].name] += move * (1 - f);
    target[LOCO[hi].name] += move * f;
    target.Idle = 1 - move;

    // stride phase: cadence follows speed so the planted foot does not slide
    const vn = lerp(LOCO[lo].v, LOCO[hi].v, f);
    const fn = lerp(1 / LOCO[lo].dur, 1 / LOCO[hi].dur, f);
    if (!airborne) st.phase += fn * clamp(sp / vn, 0.6, 1.45) * dt * (move > 0.01 ? 1 : 0);
    st.phase -= Math.floor(st.phase);
    for (const c of LOCO) anim[c.name].time = ((st.phase + c.off) % 1) * c.dur;

    // one-shots override the locomotion blend
    let shot = null, shotW = 0;
    if (st.jump) {
      const J = st.jump.land ? LAND : JUMP[st.jump.name], a = anim[st.jump.name];
      if (!st.jump.landed) {
        // stretch the clip's airborne frames over the physics flight
        a.time = lerp(J.t0, J.t1, clamp(st.airT / st.airDur));
        if (st.airT < 0.02) a.time = Math.max(0, J.t0 - 0.06);
        shotW = 1;
      } else if (J.t1 > J.dur - 0.05 && LAND) {
        // no landing in this clip: cross into Land from its touch-down frame
        st.jump.after += dt;
        if (st.jump.after < 0.08) { a.time = J.dur; shotW = 1; }
        else {
          st.jump = { name: 'Land', landed: true, after: 0, land: true };
        }
      } else {
        // play the landing out at normal speed, fading back into the run
        st.jump.after += dt;
        a.time = Math.min(J.dur, J.t1 + st.jump.after);
        const left = Math.min(0.35, J.dur - J.t1);
        shotW = 1 - clamp(st.jump.after / Math.max(0.12, left));
        if (shotW <= 0) st.jump = null;
      }
      shot = st.jump ? st.jump.name : null;
    } else if (airborne && anim.Fall) {
      shot = 'Fall'; shotW = st.air;   // walked off something without jumping
    } else if (st.stop) {
      st.stop.t += dt;
      const dur = anim.Stop.getClip().duration;
      anim.Stop.time = Math.min(dur, st.stop.t);
      shot = 'Stop';
      shotW = clamp(st.stop.t / 0.1) * (1 - clamp((st.stop.t - dur + 0.2) / 0.2));
      if (st.stop.t > dur) st.stop = null;
    }
    if (shot) {
      for (const n in target) target[n] *= 1 - shotW;
      target[shot] += shotW;
    }

    const k = Math.min(1, dt * (shot ? 18 : 12));
    for (const n of weighted) {
      st.w[n] += (target[n] - st.w[n]) * k;
      anim[n].setEffectiveWeight(st.w[n] < 1e-3 ? 0 : st.w[n]);
    }
    mixer.update(dt);

    // lean: bank into the turn (toward the inside), pitch with acceleration
    const sprintT = clamp((sp - GAIT.jog) / (GAIT.sprint - GAIT.jog));
    const rollT = airborne ? 0 : clamp(-st.omega * sp * 0.022, -0.22, 0.22);
    const pitchT = shot ? 0 : clamp(st.accel * 0.02, -0.14, 0.12) + sprintT * 0.05;
    lean.rotation.z = spring(st.roll, rollT, 9, dt);
    lean.rotation.x = spring(st.pitch, pitchT, 8, dt);

    // head look toward the camera's view direction
    if (camYaw !== undefined && bones.length) {
      const rel = wrap(camYaw + Math.PI - p.heading);
      const facing = 1 - clamp((Math.abs(rel) - 1.5) / 0.5);   // gone once the camera faces us
      const goal = clamp(rel, -1.1, 1.1) * facing * (1 - sprintT * 0.8) * (1 - st.air) * (shot ? 0.3 : 1);
      const a = spring(st.look, goal, 7, dt);
      if (Math.abs(a) > 1e-3) {
        person.updateMatrixWorld(true);
        bones.forEach((b, i) => {
          b.parent.getWorldQuaternion(qp);
          qr.setFromAxisAngle(UP, a * LOOK_SHARE[i]);
          // rotate about world up, expressed in the bone's parent space
          b.quaternion.premultiply(qp.clone().invert().multiply(qr).multiply(qp));
        });
      }
    }
  }

  function reset() {
    st.pivot = 0; st.omega = 0; st.accel = 0; st.air = 0; st.jump = null; st.stop = null;
    st.roll.x = st.roll.v = st.pitch.x = st.pitch.v = 0;
    lean.rotation.set(0, 0, 0);
  }

  return {
    update, animate, reset,
    offset: Object.fromEntries(LOCO.map((c) => [c.name, c.off])),
    clips: LOCO.map((c) => c.name),
    jumps: JUMP,
    /** 0..1 stride phase; a foot lands at 0 and 0.5 (footstep audio) */
    get phase() { return st.phase; },
    get turnRate() { return st.omega; },
    get landed() { return st.landed; },
    get state() { return { jump: st.jump?.name || null, stop: !!st.stop, w: { ...st.w } }; },
  };
}
