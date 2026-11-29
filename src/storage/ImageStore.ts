import { promises as fs } from 'node:fs';
import path from 'node:path';
import { childLogger } from '../logger.js';

const log = childLogger('ImageStore');

/** Limite stricte: 5 Mo = 5 242 880 octets. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

export type ImageKind = 'jpeg' | 'png';

/**
 * Détecte le type réel par inspection des octets magiques (jamais le Content-Type
 * ni l'extension d'origine). Retourne null si non conforme.
 */
export function detectImageKind(buf: Buffer): ImageKind | null {
  if (buf.length >= 3 && buf.subarray(0, 3).equals(JPEG_MAGIC)) return 'jpeg';
  if (buf.length >= 4 && buf.subarray(0, 4).equals(PNG_MAGIC)) return 'png';
  return null;
}

export function extensionFor(kind: ImageKind): string {
  return kind === 'jpeg' ? '.jpg' : '.png';
}

/**
 * Gestion du dossier /data/images: upload, renommage synchronisé avec le JSON,
 * remplacement, suppression, audit des orphelines au démarrage.
 */
export class ImageStore {
  constructor(private readonly dataDir: string) {}

  private get imagesDir(): string {
    return path.join(this.dataDir, 'images');
  }

  async ensureDir(): Promise<void> {
    await fs.mkdir(this.imagesDir, { recursive: true });
  }

  /**
   * Enregistre une image pour un message. Le fichier adopte le nom de base
   * du JSON message + extension propre. L'ancien fichier (même nom de base,
   * autre extension) est supprimé. Retourne le chemin relatif `/images/...`.
   */
  async saveForMessage(messageFile: string, buf: Buffer): Promise<string> {
    if (buf.length > MAX_IMAGE_BYTES) {
      const err = new Error('Image > 5 Mo') as Error & { statusCode: number };
      err.statusCode = 413;
      throw err;
    }
    const kind = detectImageKind(buf);
    if (!kind) {
      const err = new Error('Type image non conforme (JPEG/PNG requis)') as Error & { statusCode: number };
      err.statusCode = 415;
      throw err;
    }
    await this.ensureDir();
    const base = messageFile.replace(/\.json$/, '');
    // Supprime toute ancienne image de ce message (quelle que soit l'extension)
    await this.removeForMessage(messageFile);
    const rel = `/images/${base}${extensionFor(kind)}`;
    const abs = path.join(this.dataDir, rel.replace(/^\//, ''));
    await fs.writeFile(abs, buf);
    log.info({ rel, bytes: buf.length, kind }, 'Image enregistrée');
    return rel;
  }

  /** Supprime l'image associée à un message (toutes extensions). */
  async removeForMessage(messageFile: string): Promise<void> {
    await this.ensureDir();
    const base = messageFile.replace(/\.json$/, '');
    const entries = await fs.readdir(this.imagesDir);
    for (const name of entries) {
      if (name.startsWith(base + '.')) {
        await fs.unlink(path.join(this.imagesDir, name));
        log.info({ image: name }, 'Image supprimée');
      }
    }
  }

  /** Supprime le fichier image référencé par un chemin relatif, s'il existe. */
  async removeByRelPath(relPath: string | null): Promise<void> {
    if (!relPath) return;
    const abs = path.join(this.dataDir, relPath.replace(/^\//, ''));
    try {
      await fs.unlink(abs);
      log.info({ relPath }, 'Image supprimée (référence)');
    } catch {
      // déjà absent
    }
  }

  /** Vrai si le fichier image existe sur le disque. */
  async existsByRelPath(relPath: string | null): Promise<boolean> {
    if (!relPath) return false;
    try {
      await fs.access(path.join(this.dataDir, relPath.replace(/^\//, '')));
      return true;
    } catch {
      return false;
    }
  }

  /** Lit le binaire d'une image (pour l'attachment Pushover). */
  async readByRelPath(relPath: string): Promise<Buffer> {
    return fs.readFile(path.join(this.dataDir, relPath.replace(/^\//, '')));
  }

  /**
   * Audit au démarrage: retourne les images orphelines (sans JSON associé).
   * Elles sont journalisées WARN et signalées GUI, jamais supprimées auto.
   */
  async findOrphans(validMessageFiles: string[]): Promise<string[]> {
    await this.ensureDir();
    const bases = new Set(validMessageFiles.map((f) => f.replace(/\.json$/, '')));
    const entries = await fs.readdir(this.imagesDir);
    const orphans: string[] = [];
    for (const name of entries) {
      const base = name.replace(/\.(jpg|jpeg|png)$/i, '');
      if (!bases.has(base)) {
        orphans.push(`/images/${name}`);
        log.warn({ image: name }, 'Image orpheline détectée');
      }
    }
    return orphans;
  }
}
