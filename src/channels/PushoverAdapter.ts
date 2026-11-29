import { childLogger } from '../logger.js';
import type { NotificationChannel, NotificationMessage, NotificationResult } from '../types.js';
import type { Settings } from '../validation/schemas.js';
import { MAX_IMAGE_BYTES, detectImageKind, extensionFor } from '../storage/ImageStore.js';

const log = childLogger('PushoverAdapter');

const PUSHOVER_URL = 'https://api.pushover.net/1/messages.json';
const MAX_ATTEMPTS = 3; // retry séquentiel pour 5xx/timeout/réseau
const RETRY_DELAY_MS = 5000; // espacement minimum 5 s (exigence Pushover)
const MAX_CONCURRENT = 2; // jamais plus de 2 requêtes simultanées

/**
 * File séquentielle avec limite de concurrence (2) et keep-alive.
 * L'agent HTTP Node réutilise les connexions par défaut (keep-alive).
 */
class SendQueue {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  async acquire(): Promise<void> {
    if (this.active < MAX_CONCURRENT) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
  }

  release(): void {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }
}

const queue = new SendQueue();

export interface PushoverAdapterDeps {
  token: string;
  user: string;
  /** Fournit les réglages globaux courants (priority, sound). */
  getSettings: () => Promise<Settings>;
  /** Lit le binaire d'une image depuis son chemin relatif, ou null si absente. */
  readImage: (relPath: string) => Promise<Buffer | null>;
}

/**
 * Implémentation concrète du canal Pushover (section 4).
 * - POST https://api.pushover.net/1/messages.json, TLS vérifié (fetch par défaut).
 * - html=1 toujours actif.
 * - attachment en multipart/form-data (repli Base64 si non supporté).
 * - Retry: max 3 tentatives, ≥5 s d'écart, uniquement pour 5xx / timeout / réseau.
 * - 4xx (hors 429): aucun retry, ERROR. 429: WARN, aucun retry.
 */
export class PushoverAdapter implements NotificationChannel {
  readonly name = 'pushover';

  constructor(private readonly deps: PushoverAdapterDeps) {}

  async send(message: NotificationMessage): Promise<NotificationResult> {
    await queue.acquire();
    try {
      return await this.sendWithRetry(message);
    } finally {
      queue.release();
    }
  }

  private async sendWithRetry(message: NotificationMessage): Promise<NotificationResult> {
    const settings = await this.deps.getSettings();
    let lastError = '';

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const result = await this.sendOnce(message, settings);
        if (result.success) return result;
        // 4xx / 429 / status:0 -> pas de retry
        if (!result.retryable) {
          return { success: false, error: result.error };
        }
        lastError = result.error ?? 'erreur inconnue';
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
      if (attempt < MAX_ATTEMPTS) {
        log.warn({ attempt, err: lastError }, 'Échec réseau/5xx, retry après 5 s');
        await sleep(RETRY_DELAY_MS);
      }
    }
    log.error({ title: message.title, attempts: MAX_ATTEMPTS, err: lastError }, 'Échec définitif après 3 tentatives');
    return { success: false, error: lastError };
  }

  private async sendOnce(
    message: NotificationMessage,
    settings: Settings,
  ): Promise<NotificationResult & { retryable?: boolean }> {
    const form = new FormData();
    form.append('token', this.deps.token);
    form.append('user', this.deps.user);
    form.append('title', message.title.slice(0, 250));
    form.append('message', message.body.slice(0, 4000)); // borne dure; la validation amont garantit 1024 octets
    form.append('html', '1');
    form.append('priority', String(settings.priority));
    if (settings.sound) form.append('sound', settings.sound);
    if (message.ephemeral && message.ttlSeconds !== null) {
      form.append('ttl', String(message.ttlSeconds));
    }

    // Pièce jointe: multipart si image présente et lisible
    if (message.imagePath) {
      const buf = await this.deps.readImage(message.imagePath);
      if (!buf) {
        log.warn({ imagePath: message.imagePath, title: message.title }, 'Image manquante à l\'envoi, envoi sans pièce jointe');
      } else if (buf.length > MAX_IMAGE_BYTES) {
        log.error({ imagePath: message.imagePath, bytes: buf.length }, 'Image > 5 Mo, envoi rejeté');
        return { success: false, error: 'Image dépasse 5 Mo', retryable: false };
      } else {
        const kind = detectImageKind(buf);
        if (!kind) {
          log.warn({ imagePath: message.imagePath }, 'Signature image non reconnue, envoi sans pièce jointe');
        } else {
          const mime = kind === 'jpeg' ? 'image/jpeg' : 'image/png';
          const fileName = `attachment${extensionFor(kind)}`;
          form.append('attachment', new Blob([new Uint8Array(buf)], { type: mime }), fileName);
        }
      }
    }

    let res: Response;
    try {
      res = await fetch(PUSHOVER_URL, { method: 'POST', body: form });
    } catch (err) {
      // timeout / réseau -> retryable
      return { success: false, error: err instanceof Error ? err.message : String(err), retryable: true };
    }

    const bodyText = await res.text();
    let json: { status?: number; request?: string; errors?: string[] } = {};
    try {
      json = JSON.parse(bodyText);
    } catch {
      // corps non JSON
    }

    if (log.level === 'debug' || log.level === 'trace') {
      const safePayload = { title: message.title, priority: settings.priority, hasAttachment: !!message.imagePath, ephemeral: message.ephemeral };
      log.debug({ payload: safePayload, request: json.request }, 'Payload Pushover (sans secrets)');
    }

    if (res.status === 200 && json.status === 1) {
      log.info({ title: message.title, request: json.request }, 'Envoi réussi');
      return { success: true };
    }
    if (res.status === 429) {
      log.warn({ title: message.title, request: json.request }, 'Quota mensuel Pushover dépassé (429), aucun retry');
      return { success: false, error: 'Quota mensuel dépassé (429)', retryable: false };
    }
    if (res.status >= 400 && res.status < 500) {
      log.error({ status: res.status, errors: json.errors, request: json.request }, 'Requête invalide (4xx), aucun retry');
      return { success: false, error: `HTTP ${res.status}: ${(json.errors ?? []).join(', ')}`, retryable: false };
    }
    // 5xx -> retryable
    log.warn({ status: res.status, title: message.title, attempt: true }, 'Erreur serveur Pushover (5xx)');
    return { success: false, error: `HTTP ${res.status}`, retryable: true };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
