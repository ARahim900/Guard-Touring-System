import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { saveReceipt, readReceipts, uploadReceipts, cacheShift, cachedShift } from '../apps/portal/src/lib/guardOutbox.ts';

const fixture = (id, userId) => ({ id, userId, shiftId: 'test-shift', checkpointId: 'test-checkpoint', checkpointName: 'Test location', code: 'TEST-ONLY', method: 'qr', deviceTime: '2026-10-12T16:00:00Z', latitude: 0, longitude: 0, accuracy: 5, state: 'pending' });
const verdict = { validation: 'valid', flags: [], server_time: '2026-10-12T16:10:00Z' };

test('web outbox isolates accounts and snapshots', async () => {
  await saveReceipt(fixture('account-a-1', 'account-a'));
  await saveReceipt(fixture('account-b-1', 'account-b'));
  assert.deepEqual((await readReceipts('account-a')).map(row => row.id), ['account-a-1']);
  await cacheShift('account-a', { shift: 'a' });
  assert.equal(await cachedShift('account-b'), undefined);
  assert.equal((await cachedShift('account-a')).shift, 'a');
});

test('failed upload stays durable and retry preserves the original ID, time and GPS', async () => {
  const original = fixture('retry-id', 'retry-user');
  await saveReceipt(original);
  await assert.rejects(uploadReceipts('retry-user', async () => { throw new Error('Test network failure'); }));
  const [pending] = await readReceipts('retry-user');
  assert.equal(pending.state, 'pending');
  assert.equal(pending.error, 'Test network failure');
  await uploadReceipts('retry-user', async row => {
    for (const key of ['id', 'deviceTime', 'latitude', 'longitude', 'accuracy']) assert.equal(row[key], original[key]);
    return verdict;
  });
  const [saved] = await readReceipts('retry-user');
  assert.equal(saved.state, 'synced');
  assert.equal(saved.error, undefined);
  assert.equal(saved.serverTime, verdict.server_time);
});

test('concurrent sync calls submit once and acknowledged records are not submitted again', async () => {
  await saveReceipt(fixture('concurrent-id', 'concurrent-user'));
  let calls = 0;
  const send = async () => { calls++; return verdict; };
  await Promise.all([uploadReceipts('concurrent-user', send), uploadReceipts('concurrent-user', send)]);
  await uploadReceipts('concurrent-user', send);
  assert.equal(calls, 1);
});

test('server rejection is retained as evidence, not retried or counted as verified', async () => {
  await saveReceipt(fixture('reject-id', 'reject-user'));
  await uploadReceipts('reject-user', async () => ({ ...verdict, validation: 'rejected', flags: ['too_far'] }));
  const [saved] = await readReceipts('reject-user');
  assert.equal(saved.state, 'synced');
  assert.equal(saved.validation, 'rejected');
  assert.deepEqual(saved.flags, ['too_far']);
});

const at = (id, userId, minute) => ({ ...fixture(id, userId), deviceTime: `2026-10-12T16:0${minute}:00Z` });
// supabase-js returns database errors as plain objects, not Error instances.
const serverError = (code, message) => ({ code, message, details: null, hint: null });
const stateOf = async (userId) => Object.fromEntries((await readReceipts(userId)).map(row => [row.id, row.state]));

test('a scan the server refuses is set aside and the scans behind it still upload', async () => {
  for (const [id, minute] of [['q-1', 1], ['q-2', 2], ['q-3', 3]]) await saveReceipt(at(id, 'queue-user', minute));
  await uploadReceipts('queue-user', async row => {
    if (row.id === 'q-1') throw serverError('42501', 'This shift is not assigned to you');
    return verdict;
  });
  assert.deepEqual(await stateOf('queue-user'), { 'q-1': 'refused', 'q-2': 'synced', 'q-3': 'synced' });
  const refused = (await readReceipts('queue-user')).find(row => row.id === 'q-1');
  assert.equal(refused.error, 'This shift is not assigned to you');
  assert.equal(refused.deviceTime, '2026-10-12T16:01:00Z');
});

test('a refused scan is not sent again', async () => {
  await saveReceipt(fixture('refused-id', 'refused-user'));
  let calls = 0;
  const send = async () => { calls++; throw serverError('P0002', 'Checkpoint not found'); };
  await uploadReceipts('refused-user', send);
  await uploadReceipts('refused-user', send);
  assert.equal(calls, 1);
});

test('faults that can pass keep the scan waiting, never refused', async () => {
  const faults = [
    serverError('28000', 'Not signed in'),
    serverError('42501', 'An active guard account is required'),
    serverError('42501', 'permission denied for function submit_scan'),
    serverError('23505', 'duplicate key value'),
    serverError('57014', 'canceling statement due to statement timeout'),
    serverError('PGRST202', 'Could not find the function'),
    serverError('', 'TypeError: Failed to fetch'),
    new Error('Sign in with the guard account that recorded these scans.'),
  ];
  for (const [index, fault] of faults.entries()) {
    const user = `fault-${index}`;
    await saveReceipt(fixture(`fault-id-${index}`, user));
    await assert.rejects(uploadReceipts(user, async () => { throw fault; }));
    assert.equal((await readReceipts(user))[0].state, 'pending', fault.message);
  }
});

test('a server fault on one scan does not hold back the others, and is still reported', async () => {
  for (const [id, minute] of [['s-1', 1], ['s-2', 2]]) await saveReceipt(at(id, 'server-user', minute));
  await assert.rejects(uploadReceipts('server-user', async row => {
    if (row.id === 's-1') throw serverError('57014', 'canceling statement due to statement timeout');
    return verdict;
  }));
  assert.deepEqual(await stateOf('server-user'), { 's-1': 'pending', 's-2': 'synced' });
});

test('a lost connection stops the upload at the first scan', async () => {
  for (const [id, minute] of [['n-1', 1], ['n-2', 2]]) await saveReceipt(at(id, 'offline-user', minute));
  let calls = 0;
  await assert.rejects(uploadReceipts('offline-user', async () => { calls++; throw serverError('', 'TypeError: Failed to fetch'); }));
  assert.equal(calls, 1);
});
