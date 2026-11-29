import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { childLogger } from '../logger.js';
import {
  MessageSchema,
  MessageInputSchema,
  type Message,
  type MessageInput,
} from '../validation/schemas.js';

const log = childLogger('MessageStore');

/**
 * Stockage des messages: un fichier JSON par message dans dataDir.
 * Nommage: `Tag1_Tag2_SeqNum.json`, séquence globale croissante jamais réutilisée
 * (compteur persistant dans `<dataDir>/.seq`).
 */
export class MessageStore {
  constructor(private readonly dataDir: string) {}

  private get seqFile(): string {
    return path.join(this.dataDir, '.seq');
  }

  async ensureDir(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.mkdir(path.join(this.dataDir, 'images'), { recursive: true });
  }

  /** Prochain numéro séquentiel global (persistant, jamais réutilisé). */
  async nextSeq(): Promise<number> {
    try {
      const raw = await fs.readFile(this.seqFile, 'utf8');
      const n = parseInt(raw.trim(), 10);
      const next = Number.isFinite(n) ? n + 1 : 1;
      await fs.writeFile(this.seqFile, String(next), 'utf8');
      return next;
    } catch {
      await fs.writeFile(this.seqFile, '2', 'utf8');
      return 1;
    }
  }

  /** Construit le nom de fichier à partir des tags et d'un numéro. */
  static fileNameFor(tags: string[], seq: number): string {
    return `${tags.join('_')}_${String(seq).padStart(3, '0')}.json`;
  }

  /** Parse le nom de fichier -> { tags, seq } ou null. */
  static parseFileName(name: string): { tags: string[]; seq: number } | null {
    const m = /^(.+)_((\d{3,}))\.json$/.exec(name);
    if (!m) return null;
    return { tags: (m[1] ?? '').split('_'), seq: parseInt(m[3] ?? '0', 10) };
  }

  /** Liste tous les fichiers JSON message valides (ignore et log les invalides). */
  async list(): Promise<Array<{ file: string; message: Message }>> {
    await this.ensureDir();
    const entries = await fs.readdir(this.dataDir);
    const out: Array<{ file: string; message: Message }> = [];
    for (const name of entries) {
      if (!name.endsWith('.json') || name.startsWith('.')) continue;
      if (['fixed_schedule.json', 'random_schedule.json', 'random_history.json', 'settings.json'].includes(name)) continue;
      try {
        const raw = await fs.readFile(path.join(this.dataDir, name), 'utf8');
        const parsed = MessageSchema.safeParse(JSON.parse(raw));
        if (!parsed.success) {
          log.error({ file: name, issues: parsed.error.issues }, 'Fichier JSON invalide, ignoré');
          continue;
        }
        out.push({ file: name, message: parsed.data });
      } catch (err) {
        log.error({ file: name, err }, 'Fichier JSON illisible, ignoré');
      }
    }
    out.sort((a, b) => a.file.localeCompare(b.file));
    return out;
  }

  async read(file: string): Promise<Message> {
    const raw = await fs.readFile(path.join(this.dataDir, file), 'utf8');
    const parsed = MessageSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new Error(`Fichier ${file} invalide: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
    }
    return parsed.data;
  }

  /** Crée un nouveau message. Retourne le nom de fichier attribué. */
  async create(input: MessageInput): Promise<{ file: string; message: Message }> {
    const parsed = MessageInputSchema.parse(input);
    let seq = await this.nextSeq();
    let file = MessageStore.fileNameFor(parsed.tags, seq);
    // En cas de collision (ne devrait pas arriver avec le compteur persistant)
    while (await this.exists(file)) {
      seq = await this.nextSeq();
      file = MessageStore.fileNameFor(parsed.tags, seq);
    }
    const message: Message = {
      title: parsed.title,
      body: parsed.body,
      tags: parsed.tags,
      image_path: parsed.image_path ?? null,
      ephemeral: parsed.ephemeral,
      ttl_seconds: parsed.ttl_seconds,
    };
    await fs.writeFile(path.join(this.dataDir, file), JSON.stringify(message, null, 2), 'utf8');
    log.info({ file, title: message.title }, 'Message créé');
    return { file, message };
  }

  async exists(file: string): Promise<boolean> {
    try {
      await fs.access(path.join(this.dataDir, file));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Met à jour un message existant. Si les tags changent, renomme le fichier
   * (seq conservé) et met à jour la référence dans fixed_schedule.json via le callback.
   */
  async update(
    file: string,
    input: MessageInput,
    onRename?: (oldFile: string, newFile: string) => Promise<void>,
  ): Promise<{ file: string; message: Message }> {
    const parsed = MessageInputSchema.parse(input);
    const old = await this.read(file);
    const tagsChanged = JSON.stringify([...old.tags].sort()) !== JSON.stringify([...parsed.tags].sort());

    let newFile = file;
    if (tagsChanged) {
      const parsedName = MessageStore.parseFileName(file);
      const seq = parsedName?.seq ?? await this.nextSeq();
      newFile = MessageStore.fileNameFor(parsed.tags, seq);
      if (newFile !== file && (await this.exists(newFile))) {
        // Collision: nouveau seq
        const newSeq = await this.nextSeq();
        newFile = MessageStore.fileNameFor(parsed.tags, newSeq);
      }
    }

    const message: Message = {
      title: parsed.title,
      body: parsed.body,
      tags: parsed.tags,
      image_path: parsed.image_path !== undefined ? parsed.image_path : old.image_path,
      ephemeral: parsed.ephemeral,
      ttl_seconds: parsed.ttl_seconds,
    };

    // Écrit d'abord le nouveau fichier, puis supprime l'ancien
    await fs.writeFile(path.join(this.dataDir, newFile), JSON.stringify(message, null, 2), 'utf8');
    if (newFile !== file) {
      await fs.unlink(path.join(this.dataDir, file));
      // Renomme l'image associée si elle existe
      if (old.image_path) {
        const oldImg = path.join(this.dataDir, old.image_path.replace(/^\//, ''));
        const ext = path.extname(oldImg);
        const newImgRel = `/images/${newFile.replace(/\.json$/, '')}${ext}`;
        const newImg = path.join(this.dataDir, newImgRel.replace(/^\//, ''));
        try {
          await fs.rename(oldImg, newImg);
          message.image_path = newImgRel;
          await fs.writeFile(path.join(this.dataDir, newFile), JSON.stringify(message, null, 2), 'utf8');
        } catch {
          // image absente: on laisse image_path tel quel
        }
      }
      if (onRename) await onRename(file, newFile);
      log.info({ oldFile: file, newFile }, 'Message renommé (tags modifiés)');
    }
    log.info({ file: newFile, title: message.title }, 'Message mis à jour');
    return { file: newFile, message };
  }

  /** Met à jour uniquement le champ image_path d'un message. */
  async setImagePath(file: string, relPath: string | null): Promise<Message> {
    const msg = await this.read(file);
    msg.image_path = relPath;
    await fs.writeFile(path.join(this.dataDir, file), JSON.stringify(msg, null, 2), 'utf8');
    return msg;
  }

  /** Supprime un message (le fichier JSON; l'image est gérée par ImageStore). */
  async delete(file: string): Promise<void> {
    const msg = await this.read(file);
    await fs.unlink(path.join(this.dataDir, file));
    log.info({ file, title: msg.title }, 'Message supprimé');
  }

  /** Met à jour les références message_file dans fixed_schedule.json après renommage. */
  async findFileByTitle(title: string): Promise<string | null> {
    const all = await this.list();
    return all.find((e) => e.message.title === title)?.file ?? null;
  }

  /** Génère un UUID pour les règles de planification. */
  static newId(): string {
    return randomUUID();
  }
}
