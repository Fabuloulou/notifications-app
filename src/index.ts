import { loadConfig } from './config.js';
import { initLogger, childLogger } from './logger.js';
import { MessageStore } from './storage/MessageStore.js';
import { ImageStore } from './storage/ImageStore.js';
import { ScheduleStore } from './storage/ScheduleStore.js';
import { PushoverAdapter } from './channels/PushoverAdapter.js';
import { SchedulerEngine } from './scheduler/SchedulerEngine.js';
import { createApp } from './server/app.js';

async function main(): Promise<void> {
  const config = loadConfig();
  initLogger(config);
  const log = childLogger('main');

  log.info({ port: config.port, logLevel: config.logLevel, dataDir: config.dataDir }, 'Démarrage notifications-app');

  // Stores
  const messages = new MessageStore(config.dataDir);
  const images = new ImageStore(config.dataDir);
  const schedules = new ScheduleStore(config.dataDir);
  await messages.ensureDir();
  await images.ensureDir();
  await schedules.ensureDir();

  // Audit images orphelines au démarrage (WARN, jamais de suppression auto)
  const list = await messages.list();
  const orphans = await images.findOrphans(list.map((e) => e.file));
  if (orphans.length > 0) {
    log.warn({ orphans }, 'Images orphelines détectées au démarrage (non supprimées automatiquement)');
  }

  // Canal de notification (injection de dépendance, Pushover par défaut)
  const channel = new PushoverAdapter({
    token: config.pushoverToken,
    user: config.pushoverUser,
    getSettings: () => schedules.getSettings(),
    readImage: async (rel) => {
      if (!(await images.existsByRelPath(rel))) return null;
      return images.readByRelPath(rel);
    },
  });

  // Scheduler en arrière-plan
  const scheduler = new SchedulerEngine(messages, images, schedules, channel);
  scheduler.start();

  // Serveur HTTP
  const app = createApp({ messages, images, schedules });
  const server = app.listen(config.port, () => {
    log.info({ port: config.port }, 'Serveur HTTP à l\'écoute');
  });

  const shutdown = (signal: string) => {
    log.info({ signal }, 'Arrêt en cours');
    scheduler.stop();
    server.close(() => {
      log.info('Serveur arrêté');
      process.exit(0);
    });
    // Force après 5 s
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  // Erreur de démarrage irrécouvable (config absente, volume illisible, etc.)
  console.error(JSON.stringify({ level: 'ERROR', module: 'main', err: String(err) }));
  process.exit(1);
});
