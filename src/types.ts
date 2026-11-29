/**
 * Contrat d'abstraction du canal de notification (section 6.1 de la spec).
 * Le moteur de planification et les API dépendent UNIQUEMENT de ces interfaces.
 */

export interface NotificationMessage {
  title: string; // max 250 caractères
  body: string; // HTML, max 1024 caractères UTF-8
  imagePath: string | null; // chemin absolu local du fichier image, ou null
  ephemeral: boolean;
  ttlSeconds: number | null; // 60..86400 si ephemeral, sinon null
}

export interface NotificationResult {
  success: boolean;
  error?: string;
}

export interface NotificationChannel {
  /** Envoie une notification via le canal concerné. */
  send(message: NotificationMessage): Promise<NotificationResult>;
  readonly name: string;
}

/** Priorités Pushover autorisées (2 = emergency interdit). */
export type PushoverPriority = -2 | -1 | 0 | 1;
