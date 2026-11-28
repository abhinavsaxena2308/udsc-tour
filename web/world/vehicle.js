// Shared vehicle physics: the old updateDrive() maths with the input source pulled out, so
// the player (keyboard) and the traffic AI (path follower) drive exactly the same model.
//
// heading: radians from +z toward +x (motion = (sin h, cos h) * speed), as in main.js.

/**
 * @param {{x:number,z:number,heading:number,speed:number,maxSpeed?:number}} v
 * @param {{throttle:number, steer:number, brake:number}} input  throttle -1..1, steer -1..1 (+ = left), brake 0..1
 * @param {number} dt
 * @param {(x:number, z:number, r:number) => boolean} blocked
 * @returns {boolean} true if the step was blocked (the vehicle bounced)
 */
export function stepVehicle(v, input, dt, blocked) {
  const { throttle = 0, steer = 0, brake = 0 } = input;
  if (throttle) v.speed += throttle * (throttle * v.speed < 0 ? 16 : 7) * dt;
  else v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), 3.5 * dt);
  if (brake) v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), 22 * brake * dt);
  v.speed = Math.max(-5, Math.min(v.maxSpeed ?? 15, v.speed));
  v.heading += steer * 1.7 * dt * Math.max(-1, Math.min(1, v.speed / 4));
  const nx = v.x + Math.sin(v.heading) * v.speed * dt, nz = v.z + Math.cos(v.heading) * v.speed * dt;
  const ahead = 0.9 * Math.sign(v.speed || 1);
  const fx = nx + Math.sin(v.heading) * ahead, fz = nz + Math.cos(v.heading) * ahead;
  if (blocked(fx, fz, 0.8) || blocked(nx, nz, 0.8)) { v.speed *= -0.25; return true; }
  v.x = nx; v.z = nz;
  return false;
}

/** Keyboard input for the player's vehicle (same keys as before). */
export function keyboardInput(keys) {
  return {
    throttle: (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0),
    steer: (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0),
    brake: keys.has('Space') ? 1 : 0,
  };
}
