import { createStore, get, set, values } from 'idb-keyval';

export interface PatrolReceipt {
  id: string;
  userId: string;
  shiftId: string;
  checkpointId: string;
  checkpointName: string;
  code: string;
  method: 'qr' | 'barcode';
  deviceTime: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  /** 'issue' = the guard reported a problem at this location; the server opens an incident. */
  status?: 'normal' | 'issue';
  note?: string;
  /** 'refused' = the server will never accept this scan; it is kept on the phone, not sent again. */
  state: 'pending' | 'synced' | 'refused';
  /** The guard has shown a refused scan to the supervisor. */
  acknowledged?: boolean;
  validation?: 'valid' | 'flagged' | 'rejected';
  flags?: string[];
  serverTime?: string;
  error?: string;
}

const receipts = createStore('mb-patrol-web-receipts', 'receipts');
const snapshots = createStore('mb-patrol-web-shifts', 'shifts');

export async function saveReceipt(receipt: PatrolReceipt): Promise<void> {
  await set(receipt.id, receipt, receipts);
}

export async function readReceipts(userId: string): Promise<PatrolReceipt[]> {
  return (await values<PatrolReceipt>(receipts))
    .filter((receipt) => receipt.userId === userId)
    .sort((a, b) => b.deviceTime.localeCompare(a.deviceTime));
}

export async function cacheShift<T>(userId: string, snapshot: T): Promise<void> {
  await set(userId, snapshot, snapshots);
}

export async function cachedShift<T>(userId: string): Promise<T | undefined> {
  return get<T>(userId, snapshots);
}

export interface ScanVerdict {
  validation: 'valid' | 'flagged' | 'rejected';
  flags: string[];
  server_time: string;
}

/** Code of an error the server sent back; undefined when the server was not reached. */
function serverCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code !== '' ? code : undefined;
}

/**
 * True only for submit_scan's permanent refusals of one scan. Sign-in, permission
 * and server faults can pass, so those scans stay pending and are sent again.
 */
function isRefused(error: unknown): error is { message: string } {
  const code = serverCode(error);
  if (code === 'P0002' || code === '22023') return true;
  return code === '42501' && ['This shift is not assigned to you', 'Scan id already used'].includes((error as { message: string }).message);
}

// One sync per account in this tab. Retried requests use the original scan ID.
const syncing = new Map<string, Promise<void>>();
export function uploadReceipts(userId: string, send: (receipt: PatrolReceipt) => Promise<ScanVerdict>): Promise<void> {
  const existing = syncing.get(userId);
  if (existing) return existing;
  const task = (async () => {
    let failure: unknown;
    for (const receipt of (await readReceipts(userId)).filter((item) => item.state === 'pending').reverse()) {
      try {
        const result = await send(receipt);
        await saveReceipt({ ...receipt, state: 'synced', validation: result.validation, flags: result.flags, serverTime: result.server_time, error: undefined });
      } catch (error) {
        if (isRefused(error)) {
          await saveReceipt({ ...receipt, state: 'refused', error: error.message });
          continue;
        }
        const message = error instanceof Error ? error.message : 'Upload failed. Reconnect and retry.';
        await saveReceipt({ ...receipt, error: message });
        failure ??= error;
        // Without a reply from the server the remaining scans would fail too.
        if (!serverCode(error)) break;
      }
    }
    if (failure) throw failure;
  })().finally(() => syncing.delete(userId));
  syncing.set(userId, task);
  return task;
}
