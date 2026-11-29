import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiRouter } from './routes.js';
import type { MessageStore } from '../storage/MessageStore.js';
import type { ImageStore } from '../storage/ImageStore.js';
import type { ScheduleStore } from '../storage/ScheduleStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp(deps: { messages: MessageStore; images: ImageStore; schedules: ScheduleStore }): express.Express {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // API
  app.use('/api', createApiRouter(deps));

  // GUI statique (servie depuis dist/src/public après copie au build)
  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir));
  app.get('/', (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}
