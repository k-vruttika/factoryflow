import pino from 'pino';

/** @param {{ NODE_ENV: string, LOG_LEVEL: string }} config @param {import('pino').DestinationStream} [destination] */
export function createLogger(config, destination) {
  const pretty = config.NODE_ENV === 'development' && !destination;
  return pino(
    {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers.cookie'],
      ...(pretty && {
        transport: { target: 'pino-pretty', options: { colorize: true, singleLine: true } },
      }),
    },
    destination,
  );
}
