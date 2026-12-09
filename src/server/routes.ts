import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { MessageStore } from '../storage/MessageStore.js';
import type { ImageStore } from '../storage/ImageStore.js';
import type { ScheduleStore } from '../storage/ScheduleStore.js';
import { childLogger } from '../logger.js';
import {
  MessageInputSchema,
  FixedRuleSchema,
  RandomRuleSchema,
  SettingsSchema,
} from '../validation/schemas.js';

const log = childLogger('API');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 + 1 }, // limite dure, le vrai check est dans ImageStore
});

export interface ApiDeps {
  messages: MessageStore;
  images: ImageStore;
  schedules: ScheduleStore;
}

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

export function createApiRouter(deps: ApiDeps): Router {
  const router = Router();

  // ---------- Health ----------
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', ts: new Date().toISOString() });
  });

  // ---------- Messages ----------
  router.get('/messages', asyncHandler(async (_req, res) => {
    const list = await deps.messages.list();
    res.json(list);
  }));

  router.post('/messages', asyncHandler(async (req, res) => {
    const parsed = MessageInputSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    const { file, message } = await deps.messages.create(parsed.data);
    res.status(201).json({ file, message });
  }));

  router.put('/messages/:file', asyncHandler(async (req, res) => {
    const file = req.params.file ?? '';
    if (!file.endsWith('.json')) {
      sendError(res, 400, 'Nom de fichier invalide');
      return;
    }
    if (!(await deps.messages.exists(file))) {
      sendError(res, 404, 'Message introuvable');
      return;
    }
    const parsed = MessageInputSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    const { file: newFile, message } = await deps.messages.update(file, parsed.data, async (oldF, newF) => {
      await deps.schedules.renameMessageFileRef(oldF, newF);
    });
    res.json({ file: newFile, message });
  }));

  router.delete('/messages/:file', asyncHandler(async (req, res) => {
    const file = req.params.file ?? '';
    if (!(await deps.messages.exists(file))) {
      sendError(res, 404, 'Message introuvable');
      return;
    }
    const msg = await deps.messages.read(file);
    await deps.messages.delete(file);
    await deps.images.removeForMessage(file);
    if (msg.image_path) await deps.images.removeByRelPath(msg.image_path);
    res.json({ deleted: file });
  }));

  // Upload image pour un message (multipart)
  router.post(
    '/messages/:file/image',
    upload.single('image'),
    asyncHandler(async (req, res) => {
      const file = req.params.file ?? '';
      if (!(await deps.messages.exists(file))) {
        sendError(res, 404, 'Message introuvable');
        return;
      }
      if (!req.file) {
        sendError(res, 400, 'Aucun fichier reçu');
        return;
      }
      try {
        const rel = await deps.images.saveForMessage(file, req.file.buffer);
        await deps.messages.setImagePath(file, rel);
        res.json({ image_path: rel });
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode ?? 500;
        sendError(res, status, err instanceof Error ? err.message : 'Erreur upload');
      }
    }),
  );

  // Supprime l'image d'un message
  router.delete('/messages/:file/image', asyncHandler(async (req, res) => {
    const file = req.params.file ?? '';
    if (!(await deps.messages.exists(file))) {
      sendError(res, 404, 'Message introuvable');
      return;
    }
    await deps.images.removeForMessage(file);
    await deps.messages.setImagePath(file, null);
    res.json({ image_path: null });
  }));

  // Sert l'image d'un message
  router.get('/messages/:file/image', asyncHandler(async (req, res) => {
    const file = req.params.file ?? '';
    const msg = await deps.messages.read(file);
    if (!msg.image_path || !(await deps.images.existsByRelPath(msg.image_path))) {
      sendError(res, 404, 'Image introuvable');
      return;
    }
    const buf = await deps.images.readByRelPath(msg.image_path);
    const ext = path.extname(msg.image_path).toLowerCase();
    res.setHeader('Content-Type', ext === '.png' ? 'image/png' : 'image/jpeg');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(buf);
  }));

  // ---------- Tags existants (messages + thèmes aléatoires) ----------
  router.get('/tags', asyncHandler(async (_req, res) => {
    const set = new Set<string>();
    const list = await deps.messages.list();
    for (const e of list) for (const t of e.message.tags) set.add(t);
    const randomRules = await deps.schedules.getRandomSchedule();
    for (const r of randomRules) for (const t of r.tags) set.add(t);
    res.json(Array.from(set).sort((a, b) => a.localeCompare(b)));
  }));

  // ---------- Fixed schedule ----------
  router.get('/fixed-schedule', asyncHandler(async (_req, res) => {
    res.json(await deps.schedules.getFixedSchedule());
  }));

  router.post('/fixed-schedule', asyncHandler(async (req, res) => {
    const parsed = FixedRuleSchema.safeParse({ ...req.body, id: req.body?.id ?? randomUUID() });
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    const rules = await deps.schedules.getFixedSchedule();
    rules.push(parsed.data);
    await deps.schedules.saveFixedSchedule(rules);
    res.status(201).json(parsed.data);
  }));

  router.put('/fixed-schedule/:id', asyncHandler(async (req, res) => {
    const rules = await deps.schedules.getFixedSchedule();
    const idx = rules.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      sendError(res, 404, 'Règle introuvable');
      return;
    }
    const parsed = FixedRuleSchema.safeParse({ ...req.body, id: req.params.id });
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    rules[idx] = parsed.data;
    await deps.schedules.saveFixedSchedule(rules);
    res.json(parsed.data);
  }));

  router.delete('/fixed-schedule/:id', asyncHandler(async (req, res) => {
    const rules = await deps.schedules.getFixedSchedule();
    const filtered = rules.filter((r) => r.id !== req.params.id);
    if (filtered.length === rules.length) {
      sendError(res, 404, 'Règle introuvable');
      return;
    }
    await deps.schedules.saveFixedSchedule(filtered);
    res.json({ deleted: req.params.id });
  }));

  // ---------- Random schedule ----------
  router.get('/random-schedule', asyncHandler(async (_req, res) => {
    res.json(await deps.schedules.getRandomSchedule());
  }));

  router.post('/random-schedule', asyncHandler(async (req, res) => {
    const parsed = RandomRuleSchema.safeParse({ ...req.body, id: req.body?.id ?? randomUUID() });
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    const rules = await deps.schedules.getRandomSchedule();
    rules.push(parsed.data);
    await deps.schedules.saveRandomSchedule(rules);
    res.status(201).json(parsed.data);
  }));

  router.put('/random-schedule/:id', asyncHandler(async (req, res) => {
    const rules = await deps.schedules.getRandomSchedule();
    const idx = rules.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      sendError(res, 404, 'Règle introuvable');
      return;
    }
    const parsed = RandomRuleSchema.safeParse({ ...req.body, id: req.params.id });
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    rules[idx] = parsed.data;
    await deps.schedules.saveRandomSchedule(rules);
    res.json(parsed.data);
  }));

  router.delete('/random-schedule/:id', asyncHandler(async (req, res) => {
    const rules = await deps.schedules.getRandomSchedule();
    const filtered = rules.filter((r) => r.id !== req.params.id);
    if (filtered.length === rules.length) {
      sendError(res, 404, 'Règle introuvable');
      return;
    }
    await deps.schedules.saveRandomSchedule(filtered);
    res.json({ deleted: req.params.id });
  }));

  // ---------- Settings ----------
  router.get('/settings', asyncHandler(async (_req, res) => {
    res.json(await deps.schedules.getSettings());
  }));

  router.put('/settings', asyncHandler(async (req, res) => {
    const parsed = SettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, parsed.error.issues.map((i) => i.message).join('; '));
      return;
    }
    await deps.schedules.saveSettings(parsed.data);
    res.json(parsed.data);
  }));

  // ---------- Orphelines (audit images) ----------
  router.get('/orphans', asyncHandler(async (_req, res) => {
    const list = await deps.messages.list();
    const files = list.map((e) => e.file);
    res.json(await deps.images.findOrphans(files));
  }));

  // ---------- Erreurs ----------
  router.use((err: Error & { statusCode?: number; code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    // Multer: fichier trop volumineux -> 413 Payload Too Large
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'Image > 5 Mo' });
      return;
    }
    const status = err.statusCode ?? 500;
    if (status >= 500) log.error({ err }, 'Erreur API');
    res.status(status).json({ error: err.message || 'Erreur interne' });
  });

  return router;
}
