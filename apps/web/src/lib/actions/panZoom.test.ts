import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InputDevicePreference } from '../core/wheel.ts';
import { panZoom } from './panZoom.ts';

const eventTarget = () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() });

describe('panZoom', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The attachment runs in an effect: a read during setup would recreate it on every board
  // move and drop the drag in progress.
  it('reads no options while it sets up', () => {
    vi.stubGlobal('window', eventTarget());
    const options = {
      getViewport: vi.fn(() => ({ x: 0, y: 0, zoom: 1 })),
      onChange: vi.fn(),
      getInputDevice: vi.fn((): InputDevicePreference => 'auto'),
    };
    // Node has no DOM; setup only adds listeners.
    const node = { ...eventTarget(), dataset: {} } as unknown as HTMLElement;

    panZoom(options)(node);

    expect(options.getViewport).not.toHaveBeenCalled();
    expect(options.getInputDevice).not.toHaveBeenCalled();
    expect(options.onChange).not.toHaveBeenCalled();
  });
});
