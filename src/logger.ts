import pino from 'pino';
import type { Config } from './config.js';

let rootLogger: pino.Logger | null = null;

/**
 * Logger racine structuré (JSON sur stdout, collecté par Docker).
 * Niveaux: ERROR < WARN < INFO < DEBUG < TRACE.
 * Le niveau initial est lu depuis LOG_LEVEL directement, car les loggers
 * de module sont créés à l'import (avant main/initLogger).
 */
export function getLogger(): pino.Logger {
  if (!rootLogger) {
    const level = (process.env.LOG_LEVEL ?? 'INFO').toLowerCase();
    rootLogger = pino({
      level,
      base: { service: 'notifications-app' },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: {
        level: (label) => ({ level: label }),
      },
    });
  }
  return rootLogger;
}

/** Applique la configuration validée au logger racine (appelé depuis main). */
export function initLogger(config: Config): pino.Logger {
  const logger = getLogger();
  logger.level = config.logLevel.toLowerCase();
  return logger;
}

/** Logger enfant pour un module donné. */
export function childLogger(module: string): pino.Logger {
  return getLogger().child({ module });
}
