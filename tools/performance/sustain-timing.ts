export interface SustainPedalPoint {
  timeUs: number;
  value: number;
}

export function acousticNoteOffsetUs(
  keyOffsetUs: number,
  sustain: SustainPedalPoint[],
  timelineEndUs: number,
): number {
  let pedalDown = false;
  for (const point of sustain) {
    if (point.timeUs <= keyOffsetUs) {
      pedalDown = point.value >= 0.5;
      continue;
    }
    if (!pedalDown) return keyOffsetUs;
    if (point.value < 0.5) return point.timeUs;
  }
  return pedalDown ? Math.max(keyOffsetUs, timelineEndUs) : keyOffsetUs;
}
