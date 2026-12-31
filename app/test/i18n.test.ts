import { describe, expect, test } from 'bun:test';
import { translate } from '../src/lib/i18n';
import zh from '../src/lib/locales/zh';

describe('i18n', () => {
  test('defaults to English source strings', () => {
    expect(translate('en', 'Cancel')).toBe('Cancel');
    expect(translate('en', 'Project "{name}" created', { name: 'Alpha' })).toBe('Project "Alpha" created');
  });

  test('translates Chinese messages with interpolation', () => {
    expect(translate('zh', 'Cancel')).toBe('取消');
    expect(translate('zh', 'Project "{name}" created', { name: 'Alpha' })).toBe('已创建项目 "Alpha"');
  });

  test('falls back to English when a Chinese key is missing', () => {
    expect(translate('zh', 'Untranslated test key')).toBe('Untranslated test key');
  });

  test('keeps interpolation placeholders intact in Chinese templates', () => {
    for (const [source, template] of Object.entries(zh)) {
      const sourceVars = [...source.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
      const templateVars = [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
      expect(templateVars).toEqual(sourceVars);
    }
  });
});
