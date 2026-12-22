import { describe, expect, it } from 'vitest';
import {
  applySettingsPatch,
  codeWidthColumns,
  DEFAULT_SETTINGS,
  Settings,
  UpdateSettingsPatch,
} from './settings.ts';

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

describe('account labels', () => {
  it('change only the accounts a patch names; null removes one', () => {
    const current = { ...DEFAULT_SETTINGS, accountLabels: { a: 'Work', b: 'Home' } };
    const patch = UpdateSettingsPatch.parse({ accountLabels: { a: null, c: ' Spare ' } });
    expect(applySettingsPatch(current, patch).accountLabels).toEqual({ b: 'Home', c: 'Spare' });
  });

  it('keep other fields, and null for the default account', () => {
    const current = { ...DEFAULT_SETTINGS, defaultAccount: 'a', windowSize: 'large' as const };
    const next = applySettingsPatch(current, { defaultAccount: null });
    expect(next.defaultAccount).toBeNull();
    expect(next.windowSize).toBe('large');
  });
});

describe('simultaneous agents limits', () => {
  it('are unset in settings from before they existed', () => {
    const old: Partial<Settings> = { ...DEFAULT_SETTINGS };
    delete old.maxRunningAgents;
    delete old.machineMaxRunningAgents;
    expect(Settings.parse(old)).toMatchObject({
      maxRunningAgents: null,
      machineMaxRunningAgents: {},
    });
  });

  it('change only the machines a patch names, null removes one, and only 1 to 200 is taken', () => {
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const set = applySettingsPatch(
      DEFAULT_SETTINGS,
      UpdateSettingsPatch.parse({ machineMaxRunningAgents: { [a]: 5, [b]: 200 } }),
    );
    const patch = UpdateSettingsPatch.parse({ machineMaxRunningAgents: { [a]: null } });
    expect(applySettingsPatch(set, patch).machineMaxRunningAgents).toEqual({ [b]: 200 });
    for (const limit of [0, 201, 1.5]) {
      expect(UpdateSettingsPatch.safeParse({ maxRunningAgents: limit }).success).toBe(false);
    }
  });
});
