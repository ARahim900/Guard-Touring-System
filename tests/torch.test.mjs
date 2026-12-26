import test from 'node:test';
import assert from 'node:assert/strict';
import { setTorch, torchAvailable } from '../apps/portal/src/lib/torch.ts';

const track = (capabilities, apply = async () => {}) => ({ getCapabilities: () => capabilities, applyConstraints: apply });

test('the torch is offered only when the camera has one', () => {
  assert.equal(torchAvailable(track({ torch: true })), true);
  assert.equal(torchAvailable(track({ torch: false })), false);
  assert.equal(torchAvailable(track({})), false);
  assert.equal(torchAvailable({}), false, 'browser without getCapabilities');
  assert.equal(torchAvailable(undefined), false);
});

test('switching the torch reports whether the phone accepted it', async () => {
  const asked = [];
  assert.equal(await setTorch(track({ torch: true }, async value => { asked.push(value); }), true), true);
  assert.deepEqual(asked, [{ advanced: [{ torch: true }] }]);
  assert.equal(await setTorch(track({ torch: true }, async () => { throw new Error('refused'); }), true), false);
});
