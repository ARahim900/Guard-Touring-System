// Short sounds after a scan, so a guard knows the result without reading the
// screen: rising = verified, one note = saved, falling = not counted or review.
type ResultTone = 'success' | 'pending' | 'warning' | 'danger' | 'info';

const NOTES: Record<ResultTone, number[]> = {
  success: [660, 990],
  pending: [660],
  info: [660],
  warning: [440, 294],
  danger: [440, 294],
};

let audio: AudioContext | null = null;

/** Phones allow sound only after a tap, so call this from a tap before the scan. */
export function unlockResultSound(): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    audio ??= new AudioContext();
    if (audio.state !== 'running') void audio.resume().catch(() => undefined);
  } catch { /* Sound is a bonus: the pop-up always shows the result. */ }
}

export function playResultSound(tone: ResultTone): void {
  unlockResultSound();
  if (!audio) return;
  try {
    const context = audio;
    NOTES[tone].forEach((frequency, index) => {
      const start = context.currentTime + index * 0.16;
      const note = context.createOscillator();
      const volume = context.createGain();
      note.frequency.value = frequency;
      volume.gain.setValueAtTime(0.25, start);
      volume.gain.linearRampToValueAtTime(0, start + 0.15);
      note.connect(volume).connect(context.destination);
      note.start(start);
      note.stop(start + 0.15);
    });
  } catch { /* Sound is a bonus: the pop-up always shows the result. */ }
}
