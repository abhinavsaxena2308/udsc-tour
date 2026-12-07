// Third-person locomotion with weight, in the style of open-world action games: the character
// is never moved sideways, it turns toward the input and runs along its own facing, so
// direction changes become arcs and hard reversals become a planted pivot.
//
//   gaits      walk (hold Alt) 1.75 m/s, jog (default) 3.9 m/s, sprint (Shift) 6.8 m/s
//   momentum   separate accel / decel rates; sprint builds up slower than a jog
//   turning    turn rate falls with speed (snappy on the spot, wide arcs at a sprint);
//              a reversal above 3 m/s triggers a short pivot that bleeds speed
//   lean       the whole body banks into turns and pitches with acceleration (a lean-back
//              when braking from a sprint); a pivot group under the player carries it
//   stride     the Walk and Run clips are phase-locked (both start on the same foot, found
//              by measuring the feet at startup) and blended by speed, so the jog between
//              them has no foot sliding and no double-stepping
//   airborne   momentum is kept, steering is weak, the legs settle into a mid-stride leap
//   head look  spine, neck and head turn toward where the camera points (clamped, fades
//              out at a sprint and when the camera looks at the character's face)
//
// The rig only has Idle / Walk / Run (three.js Soldier clips), so everything above is
// procedural on top of those three.
import * as THREE from 'three';

export const GAIT = { walk: 1.75, jog: 3.9, sprint: 6.8 };
// speed (m/s) each clip matches at timeScale 1 (the old animate() used these)
const CLIP_SPEED = { Walk: 1.7, Run: 5.2 };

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
 * @param {Record<string, THREE.AnimationAction>} o.anim   Idle / Walk / Run, all playing
 * @param {THREE.AnimationMixer} o.mixer
 * @param {(x:number, z:number, r:number) => boolean} o.blocked
 * @param {() => void} [o.onLand]
 */
export function createLocomotion({ person, lean, body, anim, mixer, blocked, onLand }) {
  const dur = { Walk: anim.Walk.getClip().duration, Run: anim.Run.getClip().duration };
  const offset = calibrate();
  // Walk / Run are driven by hand from one shared phase; Idle keeps its own clock
  anim.Walk.timeScale = anim.Run.timeScale = 0;

  const st = {
    phase: 0, pivot: 0, jumpCool: 0, air: 0, omega: 0, accel: 0,
    roll: { x: 0, v: 0 }, pitch: { x: 0, v: 0 }, look: { x: 0, v: 0 },
    w: { Idle: 1, Walk: 0, Run: 0 },
    landed: 0,          // impact speed of the last landing, decays; the camera reads it
  };
  const bones = ['Spine2', 'Neck', 'Head'].map((n) => body.getObjectByName(n)).filter(Boolean);
  const LOOK_SHARE = [0.3, 0.3, 0.4];
  const qp = new THREE.Quaternion(), qr = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);

  /** Find the phase at which each clip has the left foot furthest forward. */
  function calibrate() {
    const lf = body.getObjectByName('LeftFoot'), rf = body.getObjectByName('RightFoot');
    const out = { Walk: 0, Run: 0 };
    if (!lf || !rf) return out;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    const saved = {};
    for (const n in anim) saved[n] = anim[n].getEffectiveWeight();
    for (const name of ['Walk', 'Run']) {
      let best = -Infinity;
      for (let i = 0; i < 48; i++) {
        const p = i / 48;
        for (const n in anim) anim[n].setEffectiveWeight(n === name ? 1 : 0);
        anim[name].time = p * dur[name];
        mixer.update(0);
        person.updateMatrixWorld(true);
        person.worldToLocal(lf.getWorldPosition(a));
        person.worldToLocal(rf.getWorldPosition(b));
        if (a.z - b.z > best) { best = a.z - b.z; out[name] = p; }
      }
    }
    for (const n in anim) anim[n].setEffectiveWeight(saved[n]);
    return out;
  }

  /**
   * Physics + animation for one frame on foot.
   * @param {number} dt
   * @param {object} p  the game's player state { x, z, y, vy, heading, speed }
   * @param {{ fwd:number, side:number, gait:'walk'|'jog'|'sprint', jump:boolean, camYaw:number }} input
   */
  function update(dt, p, input) {
    const grounded = p.y === 0;
    st.jumpCool -= dt;

    // ---- desired direction, camera-relative
    let want = 0, hd = p.heading;
    if (input.fwd || input.side) {
      const y = input.camYaw;
      const vx = -Math.sin(y) * input.fwd + Math.cos(y) * input.side;
      const vz = -Math.cos(y) * input.fwd - Math.sin(y) * input.side;
      hd = Math.atan2(vx, vz);
      want = GAIT[input.gait];
    }

    // ---- turning: fast on the spot, wide at speed; pivot on a hard reversal
    const d = wrap(hd - p.heading);
    if (grounded && want && Math.abs(d) > 2.3 && p.speed > 3 && st.pivot <= 0) st.pivot = 0.3;
    st.pivot -= dt;
    let maxTurn = grounded ? lerp(12, 4.2, clamp(p.speed / GAIT.sprint)) : 1.8;
    if (st.pivot > 0) maxTurn = 15;
    const turn = want ? clamp(d, -maxTurn * dt, maxTurn * dt) : 0;
    p.heading = wrap(p.heading + turn);
    st.omega = turn / Math.max(dt, 1e-4);

    // ---- speed: only accelerate as far as the body faces where it wants to go
    const prev = p.speed;
    if (grounded) {
      let target = want * (0.2 + 0.8 * Math.max(0, Math.cos(d)));
      if (st.pivot > 0) target = Math.min(target, 1.2);
      const rate = target > p.speed ? (input.gait === 'sprint' ? 5.5 : 8) : (st.pivot > 0 ? 22 : want ? 9 : 10.5);
      p.speed += clamp(target - p.speed, -rate * dt, rate * dt);
    }
    st.accel = (p.speed - prev) / Math.max(dt, 1e-4);

    // ---- move along the facing, sliding along walls
    const step = p.speed * dt;
    const nx = p.x + Math.sin(p.heading) * step, nz = p.z + Math.cos(p.heading) * step;
    const R = 0.42;
    if (!blocked(nx, nz, R)) { p.x = nx; p.z = nz; }
    else if (!blocked(nx, p.z, R)) { p.x = nx; p.speed *= 1 - dt * 3; }
    else if (!blocked(p.x, nz, R)) { p.z = nz; p.speed *= 1 - dt * 3; }
    else p.speed = 0;

    // ---- jump / gravity
    if (input.jump && grounded && st.jumpCool <= 0) {
      p.vy = 5.6 + p.speed * 0.06;
      st.jumpCool = 0.45;
    }
    const wasAir = p.y > 0;
    const vyBefore = p.vy;
    p.vy -= 18 * dt;
    p.y = Math.max(0, p.y + p.vy * dt);
    if (p.y === 0) p.vy = 0;
    if (wasAir && p.y === 0) {
      const impact = -vyBefore;
      st.landed = impact;
      st.pitch.v += impact * 0.12;              // fold forward a little on impact
      if (impact > 9) p.speed *= 0.55;          // a big drop costs momentum
      onLand?.(impact);
    }
    st.landed = Math.max(0, st.landed - dt * 30);

    animate(dt, p, input.camYaw);
  }

  /** Blend, stride, lean and head look. Also used on the start screen (speed 0). */
  function animate(dt, p, camYaw) {
    const sp = p.speed;
    const airborne = p.y > 0;
    st.air += ((airborne ? 1 : 0) - st.air) * Math.min(1, dt * 10);

    let move = clamp(sp / 0.7);
    let run = clamp((sp - GAIT.walk) / (CLIP_SPEED.Run - GAIT.walk));
    move = lerp(move, 1, st.air * 0.85);
    run = lerp(run, 0.8, st.air);
    const target = { Idle: 1 - move, Walk: move * (1 - run), Run: move * run };
    const k = Math.min(1, dt * 14);
    for (const n in target) { st.w[n] += (target[n] - st.w[n]) * k; anim[n].setEffectiveWeight(st.w[n]); }

    // stride: one phase for both clips; cadence follows speed so the feet do not slide
    if (!airborne) {
      const vn = lerp(CLIP_SPEED.Walk, CLIP_SPEED.Run, run);
      const fn = lerp(1 / dur.Walk, 1 / dur.Run, run);
      st.phase += fn * clamp(sp / vn, 0.55, 1.35) * dt * (move > 0.01 ? 1 : 0);
    } else {
      // settle into the nearest legs-apart pose: a leap
      const near = Math.round(st.phase * 2) / 2;
      st.phase += (near - st.phase) * Math.min(1, dt * 7);
    }
    st.phase -= Math.floor(st.phase);
    anim.Walk.time = ((st.phase + offset.Walk) % 1) * dur.Walk;
    anim.Run.time = ((st.phase + offset.Run) % 1) * dur.Run;
    mixer.update(dt);

    // lean: bank into the turn (toward the inside), pitch with acceleration
    const grounded = !airborne;
    const sprintT = clamp((sp - GAIT.jog) / (GAIT.sprint - GAIT.jog));
    const rollT = grounded ? clamp(-st.omega * sp * 0.022, -0.22, 0.22) : 0;
    const pitchT = clamp(st.accel * 0.02, -0.14, 0.12) + sprintT * 0.08 + (airborne ? 0.06 : 0);
    lean.rotation.z = spring(st.roll, rollT, 9, dt);
    lean.rotation.x = spring(st.pitch, pitchT, 8, dt);

    // head look toward the camera's view direction
    if (camYaw !== undefined && bones.length) {
      const rel = wrap(camYaw + Math.PI - p.heading);
      const facing = 1 - clamp((Math.abs(rel) - 1.5) / 0.5);   // gone once the camera faces us
      const goal = clamp(rel, -1.1, 1.1) * facing * (1 - sprintT * 0.8) * (1 - st.air);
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
    st.pivot = 0; st.omega = 0; st.accel = 0; st.air = 0;
    st.roll.x = st.roll.v = st.pitch.x = st.pitch.v = 0;
    lean.rotation.set(0, 0, 0);
  }

  return {
    update, animate, reset, offset,
    /** 0..1 stride phase; a foot lands at 0 and 0.5 (footstep audio) */
    get phase() { return st.phase; },
    get turnRate() { return st.omega; },
    get landed() { return st.landed; },
  };
}
