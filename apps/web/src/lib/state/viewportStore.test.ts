import { cellRect, type BoardId, type ScreenCell } from '@modelboard/shared';
import { describe, expect, it } from 'vitest';
import { cellCentre, levelCamera, workCamera } from '../core/boardLevels.ts';
import { focusViewport, panBy } from '../core/viewport.ts';
import type { SavedView } from '../ports/viewportStorage.ts';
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

describe('levels', () => {
  const levelsSetup = (saved: SavedView | null) => {
    const stored: SavedView[] = [];
    let step: (progress: number) => void = () => undefined;
    const camera = new ViewportStore(
      {
        load: () => saved,
        save: (_board, view) => {
          stored.push(view);
        },
      },
      (_ms, onProgress) => {
        step = onProgress;
        return () => undefined;
      },
    );
    const occupied: ScreenCell[] = [{ col: 0, row: 0 }];
    camera.setSize(screen);
    camera.useLevels(() => occupied);
    camera.showBoard('a' as BoardId);
    return {
      camera,
      stored,
      arrive: () => {
        step(1);
      },
    };
  };

  it('opens a board saved without levels in Work on the cell that was in the middle', () => {
    const centre = cellCentre({ col: 1, row: 0 });
    const { camera } = levelsSetup({
      viewport: { x: screen.width / 2 - centre.x, y: screen.height / 2 - centre.y, zoom: 1 },
      levels: null,
    });
    expect(camera.view).toEqual({ level: 'work', cell: { col: 1, row: 0 }, scanCentre: null });
    expect(camera.viewport).toEqual(workCamera({ col: 1, row: 0 }, screen));
  });

  it('glides between levels, pans only outside Work, and goes up a level on Escape', () => {
    const { camera, arrive } = levelsSetup(null);
    const work = camera.viewport;
    camera.set(panBy(work, 50, 0));
    expect(camera.viewport).toEqual(work);

    camera.stepLevel(1);
    arrive();
    expect(camera.level).toBe('scan');
    expect(camera.viewport).toEqual(levelCamera(camera.view, [], screen));
    const scan = camera.viewport;
    const far = { ...scan, x: scan.x - 2016 * scan.zoom, zoom: 3 };
    camera.set(far);
    expect(camera.viewport).toEqual({ ...far, zoom: scan.zoom });
    expect(camera.cell).toEqual({ col: 1, row: 0 });

    expect(camera.returnFromZoom()).toBe(true);
    arrive();
    expect(camera.level).toBe('overview');
    expect(camera.returnFromZoom()).toBe(false);

    camera.zoomToRect({ ...cellRect({ col: 0, row: 1 }), width: 300, height: 200 });
    arrive();
    expect(camera.view.level).toBe('work');
    expect(camera.viewport).toEqual(workCamera({ col: 0, row: 1 }, screen));
  });
});
