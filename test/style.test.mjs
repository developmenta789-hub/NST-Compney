import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STYLE_RULES, withStyle, splitSpeak } from '../src/style.js';

test('agent ke rules ke baad chhote jawab ka rule judta hai', () => {
  const out = withStyle('Tum Manager ho.');
  assert.ok(out.startsWith('Tum Manager ho.\n\n'));
  assert.ok(out.endsWith(STYLE_RULES));
});

test('khali ya galat rules par bhi sirf style jata hai', () => {
  assert.equal(withStyle(''), STYLE_RULES);
  assert.equal(withStyle(undefined), STYLE_RULES);
  assert.equal(withStyle('  Rules  '), 'Rules\n\n' + STYLE_RULES);
});

test('style me chhota jawab, lamba sirf maangne par, ek sawal', () => {
  assert.match(STYLE_RULES, /3 se 8 chhoti lines/);
  assert.match(STYLE_RULES, /"poora", "detail" ya "tafseel"/);
  assert.match(STYLE_RULES, /ek hi sawal/i);
});

test('style chhota hai (agent ke 8000 akshar ke rules ko dabata nahi)', () => {
  assert.ok(STYLE_RULES.length < 1200);
});

test('@@BOL line alag hoti hai aur reply se hat jati hai', () => {
  const r = splitSpeak('Plan ready hai.\n- ek\n- do\n@@BOL: Plan ready hai. Ab code likhna hai.');
  assert.equal(r.text, 'Plan ready hai.\n- ek\n- do');
  assert.equal(r.speak, 'Plan ready hai. Ab code likhna hai.');
});

test('@@BOL na ho to text jaisa hai waisa, speak khali', () => {
  assert.deepEqual(splitSpeak('Namaste Zenox'), { text: 'Namaste Zenox', speak: '' });
  assert.deepEqual(splitSpeak(undefined), { text: '', speak: '' });
});

test('@@BOL beech me ho ya khali ho, tab bhi text safe', () => {
  const r = splitSpeak('A\n@@BOL: bolo\nB\n@@BOL:');
  assert.equal(r.text, 'A\nB');
  assert.equal(r.speak, 'bolo');
});

test('speak 600 akshar se zyada nahi', () => {
  assert.ok(splitSpeak('x\n@@BOL: ' + 'a'.repeat(900)).speak.length <= 600);
});

test('style me @@BOL ka niyam hai', () => {
  assert.match(STYLE_RULES, /@@BOL/);
});
