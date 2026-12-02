import assert from 'node:assert/strict';
import test from 'node:test';
import { detectLocale, t } from './i18n.js';

test('i18n: locales return distinct confirm copy', () => {
  assert.match(t('ru', 'buttonOnlyConfirm'), /Текстовое/);
  assert.match(t('be', 'buttonOnlyConfirm'), /Тэкставае/);
  assert.match(t('en', 'buttonOnlyConfirm'), /Text confirmation/);
});

test('i18n: detectLocale', () => {
  assert.equal(detectLocale('Покажи баланс'), 'ru');
  assert.equal(detectLocale('please show balance'), 'en');
  assert.equal(detectLocale('Пакажы рахунак калі ласка'), 'be');
});
