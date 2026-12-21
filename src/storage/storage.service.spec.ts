import { ConfigService } from '@nestjs/config';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { StorageService } from './storage.service.js';

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(),
}));

const mockGetSignedUrl = getSignedUrl as jest.Mock;

describe('StorageService', () => {
  let service: StorageService;
  let send: jest.Mock;

  const config = {
    get: jest.fn((key: string) =>
      key === 'R2_BUCKET' ? 'media-bucket' : undefined,
    ),
  } as unknown as ConfigService;

  beforeEach(() => {
    jest.clearAllMocks();
    send = jest.fn();
    const client = { send } as unknown as S3Client;
    service = new StorageService(client, config);
  });

  describe('presigning', () => {
    it('presigns a PUT against the configured bucket and expiry', async () => {
      mockGetSignedUrl.mockResolvedValue('https://r2.example/put');

      await expect(
        service.presignPut('staging/u/m-1', 'image/jpeg', 600),
      ).resolves.toBe('https://r2.example/put');

      const [client, command, options] = mockGetSignedUrl.mock.calls[0] as [
        S3Client,
        PutObjectCommand,
        { expiresIn: number },
      ];
      expect(client).toBeDefined();
      expect(command).toBeInstanceOf(PutObjectCommand);
      expect(command.input).toEqual({
        Bucket: 'media-bucket',
        Key: 'staging/u/m-1',
        ContentType: 'image/jpeg',
      });
      expect(options).toEqual({ expiresIn: 600 });
    });

    it('presigns a GET against the configured bucket and expiry', async () => {
      mockGetSignedUrl.mockResolvedValue('https://r2.example/get');

      await expect(service.presignGet('requests/m-1.jpg', 900)).resolves.toBe(
        'https://r2.example/get',
      );

      const [, command, options] = mockGetSignedUrl.mock.calls[0] as [
        S3Client,
        GetObjectCommand,
        { expiresIn: number },
      ];
      expect(command).toBeInstanceOf(GetObjectCommand);
      expect(command.input).toEqual({
        Bucket: 'media-bucket',
        Key: 'requests/m-1.jpg',
      });
      expect(options).toEqual({ expiresIn: 900 });
    });
  });

  describe('head', () => {
    it('maps object metadata', async () => {
      send.mockResolvedValue({
        ContentLength: 482113,
        ContentType: 'image/png',
      });

      await expect(service.head('requests/m-1.png')).resolves.toEqual({
        byteSize: 482113,
        contentType: 'image/png',
      });
      const command = (send.mock.calls[0] as [HeadObjectCommand])[0];
      expect(command).toBeInstanceOf(HeadObjectCommand);
      expect(command.input).toEqual({
        Bucket: 'media-bucket',
        Key: 'requests/m-1.png',
      });
    });

    it.each([
      ['NotFound', Object.assign(new Error('missing'), { name: 'NotFound' })],
      ['NoSuchKey', Object.assign(new Error('missing'), { name: 'NoSuchKey' })],
      [
        'HTTP 404',
        Object.assign(new Error('missing'), {
          $metadata: { httpStatusCode: 404 },
        }),
      ],
    ])('returns null for a %s response', async (_label, error) => {
      send.mockRejectedValue(error);

      await expect(service.head('missing')).resolves.toBeNull();
    });

    it('rethrows non-404 failures', async () => {
      const denied = Object.assign(new Error('denied'), {
        $metadata: { httpStatusCode: 403 },
      });
      send.mockRejectedValue(denied);

      await expect(service.head('requests/m-1.png')).rejects.toBe(denied);
    });
  });

  describe('readPrefix', () => {
    it('reads the first bytes with a Range request', async () => {
      const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
      send.mockResolvedValue({
        Body: { transformToByteArray: () => Promise.resolve(bytes) },
      });

      await expect(service.readPrefix('requests/m-1.jpg')).resolves.toEqual(
        Buffer.from(bytes),
      );
      const command = (send.mock.calls[0] as [GetObjectCommand])[0];
      expect(command).toBeInstanceOf(GetObjectCommand);
      expect(command.input).toEqual({
        Bucket: 'media-bucket',
        Key: 'requests/m-1.jpg',
        Range: 'bytes=0-15',
      });
    });

    it('honours a custom prefix length', async () => {
      send.mockResolvedValue({
        Body: {
          transformToByteArray: () => Promise.resolve(new Uint8Array([1, 2])),
        },
      });

      await service.readPrefix('requests/m-1.jpg', 8);

      const command = (send.mock.calls[0] as [GetObjectCommand])[0];
      expect(command.input.Range).toBe('bytes=0-7');
    });

    it('rejects when the body cannot be read', async () => {
      send.mockResolvedValue({ Body: undefined });

      await expect(service.readPrefix('requests/m-1.jpg')).rejects.toThrow(
        'Could not read object body',
      );
    });
  });

  describe('object operations', () => {
    it('copies with an encoded source key', async () => {
      send.mockResolvedValue({});

      await service.copy('staging/u/m-1', 'requests/m-1.jpg');

      const command = (send.mock.calls[0] as [CopyObjectCommand])[0];
      expect(command).toBeInstanceOf(CopyObjectCommand);
      expect(command.input).toEqual({
        Bucket: 'media-bucket',
        CopySource: 'media-bucket/staging%2Fu%2Fm-1',
        Key: 'requests/m-1.jpg',
      });
    });

    it('deletes an object', async () => {
      send.mockResolvedValue({});

      await service.remove('staging/u/m-1');

      const command = (send.mock.calls[0] as [DeleteObjectCommand])[0];
      expect(command).toBeInstanceOf(DeleteObjectCommand);
      expect(command.input).toEqual({
        Bucket: 'media-bucket',
        Key: 'staging/u/m-1',
      });
    });

    it('swallows missing objects on delete', async () => {
      send.mockRejectedValue(
        Object.assign(new Error('missing'), { name: 'NoSuchKey' }),
      );

      await expect(service.remove('missing')).resolves.toBeUndefined();
    });

    it('rethrows other delete failures', async () => {
      const denied = Object.assign(new Error('denied'), {
        $metadata: { httpStatusCode: 403 },
      });
      send.mockRejectedValue(denied);

      await expect(service.remove('staging/u/m-1')).rejects.toBe(denied);
    });

    it('treats bulk cleanup as best-effort', async () => {
      const warnSpy = jest
        .spyOn(
          (service as unknown as { logger: { warn: () => void } }).logger,
          'warn',
        )
        .mockImplementation(() => undefined);
      send
        .mockRejectedValueOnce(new Error('one failed'))
        .mockResolvedValueOnce({});

      await expect(
        service.removeMany(['staging/u/m-1', 'staging/u/m-2']),
      ).resolves.toBeUndefined();
      expect(send).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });
  });
});
