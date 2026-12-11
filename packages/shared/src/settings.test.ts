import { describe, expect, it } from 'vitest';
import { codeWidthColumns, DEFAULT_SETTINGS, Settings, UpdateSettingsPatch } from './settings.ts';

describe('code width setting', () => {
  it('parses settings from before it existed, with the default', () => {
    const old: Partial<Settings> = { ...DEFAULT_SETTINGS };
    delete old.codeWidth;
    const parsed = Settings.parse(old);
    expect(parsed.codeWidth).toBe('100');
  });

  it('is not part of a patch that does not name it', () => {
    expect(UpdateSettingsPatch.parse({ windowSize: 'large' })).toEqual({ windowSize: 'large' });
  });

  it('maps choices to columns, "none" to no limit', () => {
    expect(codeWidthColumns('80')).toBe(80);
    expect(codeWidthColumns('120')).toBe(120);
    expect(codeWidthColumns('none')).toBeNull();
  });
});
