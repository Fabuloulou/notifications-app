import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { childLogger } from '../logger.js';
import {
  FixedScheduleSchema,
  RandomScheduleSchema,
  RandomHistorySchema,
  SettingsSchema,
  DEFAULT_SETTINGS,
  type FixedRule,
  type RandomRule,
  type RandomHistoryEntry,
  type Settings,
} from '../validation/schemas.js';

const log = childLogger('ScheduleStore');

/**
 * Persistance centralisée des fichiers de configuration du répertoire /data :
 * fixed_schedule.json, random_schedule.json, random_history.json, settings.json.
 * Chaque lecture/écriture passe par la validation Zod.
 */
export class ScheduleStore {
  constructor(private readonly dataDir: string) {}

  private file(name: string): string {
    return path.join(this.dataDir, name);
  }

  async ensureDir(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
  }

  private async readJson<T>(name: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
    try {
      const raw = await fs.readFile(this.file(name), 'utf8');
      const parsed = schema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
      log.error({ file: name }, 'Fichier de config invalide, fallback appliqué');
      return fallback;
    } catch {
      return fallback;
    }
  }

  private async writeJson(name: string, data: unknown): Promise<void> {
    await fs.writeFile(this.file(name), JSON.stringify(data, null, 2), 'utf8');
  }

  // ---- fixed_schedule.json ----
  async getFixedSchedule(): Promise<FixedRule[]> {
    return this.readJson<FixedRule[]>('fixed_schedule.json', FixedScheduleSchema, []);
  }
  async saveFixedSchedule(rules: FixedRule[]): Promise<void> {
    const parsed = FixedScheduleSchema.parse(rules);
    await this.writeJson('fixed_schedule.json', parsed);
  }
  /** Met à jour les références message_file après renommage d'un message. */
  async renameMessageFileRef(oldFile: string, newFile: string): Promise<void> {
    const rules = await this.getFixedSchedule();
    let changed = false;
    for (const r of rules) {
      if (r.message_file === oldFile) {
        r.message_file = newFile;
        changed = true;
      }
    }
    if (changed) {
      await this.saveFixedSchedule(rules);
      log.info({ oldFile, newFile }, 'Références fixed_schedule mises à jour');
    }
  }

  // ---- random_schedule.json ----
  async getRandomSchedule(): Promise<RandomRule[]> {
    return this.readJson<RandomRule[]>('random_schedule.json', RandomScheduleSchema, []);
  }
  async saveRandomSchedule(rules: RandomRule[]): Promise<void> {
    const parsed = RandomScheduleSchema.parse(rules);
    await this.writeJson('random_schedule.json', parsed);
  }

  // ---- random_history.json ----
  async getRandomHistory(): Promise<RandomHistoryEntry[]> {
    return this.readJson<RandomHistoryEntry[]>('random_history.json', RandomHistorySchema, []);
  }
  async saveRandomHistory(entries: RandomHistoryEntry[]): Promise<void> {
    const parsed = RandomHistorySchema.parse(entries);
    await this.writeJson('random_history.json', parsed);
  }

  // ---- settings.json ----
  async getSettings(): Promise<Settings> {
    return this.readJson<Settings>('settings.json', SettingsSchema, DEFAULT_SETTINGS);
  }
  async saveSettings(settings: Settings): Promise<void> {
    const parsed = SettingsSchema.parse(settings);
    await this.writeJson('settings.json', parsed);
    log.info({ settings: parsed }, 'Réglages sauvegardés');
  }
}
