import pino from 'pino';
import { config } from './index.js';

function buildTransport(): pino.TransportSingleOptions | undefined {
  if (config.NODE_ENV === 'development') {
    return {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'HH:MM:ss.l',
        ignore: 'pid,hostname',
        singleLine: false,
      } satisfies Record<string, unknown>,
    };
  }
  return undefined;
}

export const logger = pino({
  level: config.LOG_LEVEL,
  base: {
    service: 'emaar-backend',
    env: config.NODE_ENV,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level(label) {
      return { level: label };
    },
  },
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'password', 'passwordHash', 'accessToken', 'refreshToken'],
    censor: '[REDACTED]',
  },
  transport: buildTransport(),
});
