import test from 'node:test';
import assert from 'node:assert/strict';
import { playResultSound, unlockResultSound } from '../apps/portal/src/lib/resultSound.ts';

test('no sound support never breaks a scan', () => {
  assert.doesNotThrow(() => { unlockResultSound(); playResultSound('success'); });
});

test('verified, saved and not counted sound different', () => {
  const played = [];
  globalThis.AudioContext = class {
    state = 'running'; currentTime = 0; destination = {};
    resume() { return Promise.resolve(); }
    createOscillator() { const osc = { frequency: { value: 0 }, connect: (next) => next, start: () => played.push(osc.frequency.value), stop: () => {} }; return osc; }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect: (next) => next }; }
  };
  const heard = (tone) => { played.length = 0; playResultSound(tone); return [...played]; };
  const success = heard('success'), pending = heard('pending'), danger = heard('danger');
  assert.ok(success.length === 2 && success[1] > success[0], 'verified rises');
  assert.ok(danger.length === 2 && danger[1] < danger[0], 'not counted falls');
  assert.equal(pending.length, 1);
  assert.deepEqual(heard('warning'), danger);
  delete globalThis.AudioContext;
});
