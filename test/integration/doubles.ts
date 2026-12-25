import type { StoredObject } from '../../src/storage/storage.service.js';
import type { PushPayload } from '../../src/push/push.service.js';

/**
 * In-memory stand-in for R2/S3. The application's storage behaviour
 * (presigning, HEAD checks, magic-byte reads, copy, delete) is real code; only
 * the network calls are replaced. Tests can inspect which keys exist to verify
 * the copy/rollback strategy.
 */
export class InMemoryStorage {
  readonly objects = new Map<string, { bytes: Buffer; contentType?: string }>();

  put(key: string, bytes: Buffer, contentType?: string): void {
    this.objects.set(key, { bytes, contentType });
  }

  has(key: string): boolean {
    return this.objects.has(key);
  }

  keys(): string[] {
    return [...this.objects.keys()];
  }

  presignPut(
    key: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string> {
    void contentType;
    void expiresInSeconds;
    return Promise.resolve(
      `https://storage.test/put/${encodeURIComponent(key)}`,
    );
  }

  presignGet(key: string, expiresInSeconds: number): Promise<string> {
    void expiresInSeconds;
    return Promise.resolve(
      `https://storage.test/get/${encodeURIComponent(key)}`,
    );
  }

  head(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);
    if (!object) return Promise.resolve(null);
    return Promise.resolve({
      byteSize: object.bytes.length,
      contentType: object.contentType,
    });
  }

  readPrefix(key: string, length = 16): Promise<Buffer> {
    const object = this.objects.get(key);
    if (!object) return Promise.reject(new Error(`Missing object ${key}`));
    return Promise.resolve(object.bytes.subarray(0, length));
  }

  copy(fromKey: string, toKey: string): Promise<void> {
    const object = this.objects.get(fromKey);
    if (!object) return Promise.reject(new Error(`Missing object ${fromKey}`));
    this.objects.set(toKey, object);
    return Promise.resolve();
  }

  remove(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  removeMany(keys: string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key);
    return Promise.resolve();
  }
}

export interface PushRecorder {
  sendToUser: jest.Mock<Promise<void>, [string, PushPayload]>;
  sendTest: jest.Mock<Promise<void>, [string]>;
}

export function createPushRecorder(): PushRecorder {
  const sendToUser = jest.fn<Promise<void>, [string, PushPayload]>();
  sendToUser.mockResolvedValue(undefined);
  const sendTest = jest.fn<Promise<void>, [string]>();
  sendTest.mockResolvedValue(undefined);
  return { sendToUser, sendTest };
}
