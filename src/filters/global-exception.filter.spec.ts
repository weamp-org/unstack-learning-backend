import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  HttpStatus,
  InternalServerErrorException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';

import { GlobalExceptionFilter } from './global-exception.filter.js';

function prismaError(code: string, message = 'database exploded: secret') {
  return new PrismaClientKnownRequestError(message, {
    code,
    clientVersion: '7.10.1',
  });
}

function responseBody(json: jest.Mock): Record<string, unknown> {
  const calls = json.mock.calls as [[Record<string, unknown>]];
  return calls[0][0];
}

describe('GlobalExceptionFilter', () => {
  let filter: GlobalExceptionFilter;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  function capture(url = '/api/v1/requests/r-1') {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const response = { status } as unknown as Response;
    const request = { method: 'GET', url } as Request;
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as ArgumentsHost;
    return { host, status, json };
  }

  beforeEach(() => {
    filter = new GlobalExceptionFilter();
    const logger = (
      filter as unknown as { logger: { error: jest.Mock; warn: jest.Mock } }
    ).logger;
    errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the public shape for a string HttpException', () => {
    const { host, status, json } = capture();

    filter.catch(new BadRequestException('Subject is not available'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = responseBody(json);
    expect(body).toMatchObject({
      statusCode: HttpStatus.BAD_REQUEST,
      message: 'Subject is not available',
      error: 'Bad Request',
      path: '/api/v1/requests/r-1',
    });
    expect(typeof body.timestamp).toBe('string');
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('joins validation message arrays into one readable string', () => {
    const { host, status, json } = capture();
    const exception = new HttpException(
      {
        message: ['isAdmin should not exist', 'topic should not be empty'],
        error: 'Bad Request',
      },
      HttpStatus.BAD_REQUEST,
    );

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'isAdmin should not exist, topic should not be empty',
      }),
    );
  });

  it.each([
    ['P2002', HttpStatus.CONFLICT, 'Resource already exists'],
    ['P2025', HttpStatus.NOT_FOUND, 'Resource not found'],
    ['P2003', HttpStatus.BAD_REQUEST, 'Referenced resource does not exist'],
  ])('translates Prisma %s to %s', (code, expectedStatus, message) => {
    const { host, status, json } = capture();

    filter.catch(prismaError(code), host);

    expect(status).toHaveBeenCalledWith(expectedStatus);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: expectedStatus, message }),
    );
  });

  it('does not leak Prisma details for an unknown error code', () => {
    const { host, status, json } = capture();

    filter.catch(prismaError('P9999'), host);

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = responseBody(json);
    expect(body).toMatchObject({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      error: 'Internal Server Error',
    });
    expect(JSON.stringify(body)).not.toContain('secret');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('never exposes an unexpected exception message to clients', () => {
    const { host, status, json } = capture();

    filter.catch(
      new Error('connection string postgres://user:password@host failed'),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = responseBody(json);
    expect(body.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('password');
    expect(JSON.stringify(body)).not.toContain('connection string');
    // The diagnostic stays server-side.
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('connection string'),
      expect.any(String),
    );
  });

  it('redacts a 5xx HttpException message as well', () => {
    const { host, status, json } = capture();

    filter.catch(
      new InternalServerErrorException('upstream secret leaked'),
      host,
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const body = responseBody(json);
    expect(body.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('upstream secret');
  });

  it('redacts non-Error throws as well', () => {
    const { host, json } = capture();

    filter.catch('raw secret from a rejected promise', host);

    const body = responseBody(json);
    expect(body.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('raw secret');
  });
});
