/**
 * Calls `onProgress` with rising values up to 1 over `durationMs`, or once with 1, possibly before
 * returning, where motion is unwanted. The returned function stops it.
 */
export type Animate = (durationMs: number, onProgress: (progress: number) => void) => () => void;
