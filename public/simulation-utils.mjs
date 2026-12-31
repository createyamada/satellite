export const STEP_DAYS = 0.25; // Must match DT in sim.cpp (6 hours).
export class FixedStepClock {
  accumulator = 0;
  days = 0;
  advance(seconds, daysPerSecond, step) {
    this.accumulator += Math.max(0, Math.min(seconds, 0.1)) * daysPerSecond;
    let count = 0;
    while (this.accumulator + 1e-10 >= STEP_DAYS) {
      step();
      this.accumulator = Math.max(0, this.accumulator - STEP_DAYS);
      this.days += STEP_DAYS;
      count++;
    }
    return count;
  }
  reset() { this.accumulator = 0; this.days = 0; }
}
export function appendTrail(trail, x, y, z) {
  const capacity = trail.positions.length / 3;
  if (trail.count === capacity) trail.positions.copyWithin(0, 3);
  else trail.count++;
  trail.positions.set([x, y, z], (trail.count - 1) * 3);
}
