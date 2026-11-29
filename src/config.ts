import { z } from 'zod';

/**
 * Configuration runtime, alimentée exclusivement par les variables
 * d'environnement (section 5.1). Aucune credential n'est écrite dans /data.
 */
export const ConfigSchema = z.object({
  port: z.coerce.number().int().min(1).max(65535).default(80),
  pushoverToken: z.string().min(1, 'PUSHOVER_TOKEN obligatoire'),
  pushoverUser: z.string().min(1, 'PUSHOVER_USER obligatoire'),
  logLevel: z.enum(['ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE']).default('INFO'),
  dataDir: z.string().default('/data'),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = ConfigSchema.safeParse({
    port: env.PORT ?? '80',
    pushoverToken: env.PUSHOVER_TOKEN ?? '',
    pushoverUser: env.PUSHOVER_USER ?? '',
    logLevel: env.LOG_LEVEL ?? 'INFO',
    dataDir: env.DATA_DIR ?? '/data',
  });
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuration invalide: ${issues}`);
  }
  return parsed.data;
}
