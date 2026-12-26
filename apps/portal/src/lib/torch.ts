// Phone torch, switched through the camera that is already open for scanning.
// Not every browser or camera offers it, so the button is shown only when it does.
// `torch` is missing from TypeScript's own camera types.
type TorchCapabilities = MediaTrackCapabilities & { torch?: boolean };
type TorchConstraints = MediaTrackConstraints & { advanced: (MediaTrackConstraintSet & { torch: boolean })[] };

export function torchAvailable(track: MediaStreamTrack | undefined): boolean {
  if (typeof track?.getCapabilities !== 'function') return false;
  return (track.getCapabilities() as TorchCapabilities).torch === true;
}

/** Returns false when the phone would not switch the torch. */
export async function setTorch(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  try {
    const constraints: TorchConstraints = { advanced: [{ torch: on }] };
    await track.applyConstraints(constraints);
    return true;
  } catch { return false; }
}
