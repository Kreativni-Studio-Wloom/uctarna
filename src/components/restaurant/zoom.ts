export const ZOOM_STEP = 1.08;

export function wheelZoomFactor(event: Pick<WheelEvent, 'deltaMode' | 'deltaY' | 'ctrlKey'>) {
  // Trackpads emit many fractional pixel deltas, mice can report whole lines or pages.
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
  const delta = event.deltaY * unit * (event.ctrlKey ? 3 : 1);
  return Math.exp(-Math.max(-100, Math.min(100, delta)) * 0.0005);
}

export const pinchZoomFactor = (ratio: number) => Math.pow(Math.max(ratio, 0.01), 0.7);
