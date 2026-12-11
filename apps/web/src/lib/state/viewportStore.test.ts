import type { BoardId } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { focusViewport, panBy } from '../core/viewport.ts';
import { ViewportStore } from './viewportStore.svelte.ts';

const screen = { width: 1000, height: 800 };
const small = { x: 100, y: 100, width: 200, height: 100 };
const large = { x: 2000, y: 0, width: 1904, height: 800 };

const setup = () => {
  let step: (progress: number) => void = () => undefined;
  const camera = new ViewportStore(
    { load: () => null, save: () => undefined },
    (_ms, onProgress) => {
      step = onProgress;
      return () => {
        step = () => undefined;
      };
    },
  );
  camera.setSize(screen);
  camera.showBoard('a' as BoardId);
  return {
    camera,
    start: camera.viewport,
    step: (progress: number) => {
      step(progress);
    },
  };
};

describe('zoom to window', () => {
  it('centres the window with padding and a capped zoom', () => {
    expect(focusViewport(small, screen)).toEqual({ x: 250, y: 212.5, zoom: 1.25 });
    expect(focusViewport(large, screen)).toEqual({ x: -976, y: 200, zoom: 0.5 });
  });

  it('returns to the view from before the first zoom, also after panning', () => {
    const { camera, start, step } = setup();
    camera.zoomToRect(small);
    step(0.5);
    // Zooming on mid-glide keeps the original.
    camera.zoomToRect(large);
    step(1);
    expect(camera.viewport).toEqual(focusViewport(large, screen));
    camera.set(panBy(camera.viewport, 30, 0));

    expect(camera.returnFromZoom()).toBe(true);
    step(1);
    expect(camera.viewport).toEqual(start);
    expect(camera.returnFromZoom()).toBe(false);
  });

  it('stops gliding when the user moves, and forgets once they zoom or switch boards', () => {
    const { camera, step } = setup();
    camera.zoomToRect(small);
    camera.zoomIn();
    const own = camera.viewport;
    step(1);
    expect(camera.viewport).toEqual(own);
    expect(camera.returnFromZoom()).toBe(false);

    camera.zoomToRect(large);
    camera.showBoard('b' as BoardId);
    expect(camera.returnFromZoom()).toBe(false);
  });
});
