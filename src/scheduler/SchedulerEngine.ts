import { childLogger } from '../logger.js';
import type { NotificationChannel, NotificationMessage } from '../types.js';
import { MessageStore } from '../storage/MessageStore.js';
import { ImageStore } from '../storage/ImageStore.js';
import { ScheduleStore } from '../storage/ScheduleStore.js';
import {
  timeToMinutes,
  minutesToTime,
  type FixedRule,
  type RandomRule,
} from '../validation/schemas.js';

const log = childLogger('Scheduler');

/**
 * Moteur de planification (section 3).
 * Boucle unique alignée sur le changement de minute (00 s), référence horloge
 * système locale. Aucune rattrapage rétroactif (Drop-on-Miss). Idempotence par
 * minute: une même minute n'est jamais réévaluée deux fois.
 */
export class SchedulerEngine {
  private lastProcessedMinute: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly messages: MessageStore,
    private readonly images: ImageStore,
    private readonly schedules: ScheduleStore,
    private readonly channel: NotificationChannel,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    log.info('Scheduler démarré');
    // Aligne la première évaluation sur le prochain passage à 00 secondes
    const now = new Date();
    const msToNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
    this.timer = setTimeout(() => this.tick(), msToNextMinute);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    log.info('Scheduler arrêté');
  }

  private scheduleNext(): void {
    if (!this.running) return;
    const now = new Date();
    const msToNextMinute = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
    this.timer = setTimeout(() => this.tick(), Math.max(msToNextMinute, 1000));
  }

  private async tick(): Promise<void> {
    try {
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()} ${hh}:${mm}`;
      if (this.lastProcessedMinute === minuteKey) {
        // Ne PAS appeler scheduleNext() ici : le finally le fait déjà.
        // L'appeler deux fois créait 2 timers par tick dupliqué, puis une
        // croissance exponentielle (×2/min) de timers retenus -> OOM heap.
        return;
      }
      this.lastProcessedMinute = minuteKey;
      const time = `${hh}:${mm}`;
      const day = now.getDay(); // 0 = dimanche

      await this.evaluateFixed(time, day);
      await this.evaluateRandom(time, day, now);
    } catch (err) {
      log.error({ err }, 'Erreur non fatale dans le scheduler, la boucle continue');
    } finally {
      this.scheduleNext();
    }
  }

  // ---------- Section 3.1: heure fixe ----------
  private async evaluateFixed(time: string, day: number): Promise<void> {
    const rules = await this.schedules.getFixedSchedule();
    const due = rules.filter((r) => r.enabled && r.time === time);
    for (const rule of due) {
      if (rule.recurrence === 'WEEKLY' && !rule.days.includes(day)) continue;
      await this.sendFixedRule(rule);
      if (rule.recurrence === 'ONCE') {
        rule.enabled = false;
        await this.schedules.saveFixedSchedule(rules);
        log.info({ ruleId: rule.id }, 'Règle ONCE désactivée après émission');
      }
    }
  }

  private async sendFixedRule(rule: FixedRule): Promise<void> {
    try {
      const msg = await this.messages.read(rule.message_file);
      await this.dispatch(msg, `fixed:${rule.id}`);
    } catch (err) {
      log.error({ ruleId: rule.id, file: rule.message_file, err }, 'Échec envoi heure fixe');
    }
  }

  // ---------- Section 3.2: aléatoire par thème ----------
  /**
   * Heures d'envoi déterministes pour un jour actif:
   * count=1 -> [start]; count>1 -> start + i*intervalle arrondi à la minute.
   */
  static computeSendTimes(start: string, end: string, count: number): string[] {
    if (count <= 1) return [start];
    const s = timeToMinutes(start);
    const e = timeToMinutes(end);
    const interval = (e - s) / (count - 1);
    const times: string[] = [];
    for (let i = 0; i < count; i++) {
      times.push(minutesToTime(Math.round(s + i * interval)));
    }
    return times;
  }

  private async evaluateRandom(time: string, day: number, now: Date): Promise<void> {
    const rules = await this.schedules.getRandomSchedule();
    for (const rule of rules) {
      if (!rule.enabled) continue;
      const slot = rule.weekdays[String(day) as '0' | '1' | '2' | '3' | '4' | '5' | '6'];
      if (!slot || !slot.active) continue;
      const times = SchedulerEngine.computeSendTimes(slot.start, slot.end, slot.count);
      if (!times.includes(time)) continue;
      await this.sendRandomPick(rule, now);
    }
  }

  private async sendRandomPick(rule: RandomRule, now: Date): Promise<void> {
    const all = await this.messages.list();
    const eligible = all.filter((e) => e.message.tags.some((t) => rule.tags.includes(t)));

    if (eligible.length === 0) {
      // WARN une seule fois par jour de déclenchement
      const dayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
      const warnKey = `random-empty:${rule.id}:${dayKey}`;
      if (!SchedulerEngine.warnedToday.has(warnKey)) {
        SchedulerEngine.warnedToday.add(warnKey);
        log.warn({ ruleId: rule.id, tags: rule.tags }, 'Aucun message éligible pour le tag, aucun envoi');
      }
      return;
    }

    const history = await this.schedules.getRandomHistory();
    let entry = history.find((h) => h.rule_id === rule.id);
    if (!entry) {
      entry = { rule_id: rule.id, sent: [] };
      history.push(entry);
    }
    // Purge des références obsolètes (fichiers supprimés/renommés)
    const existingFiles = new Set(all.map((e) => e.file));
    entry.sent = entry.sent.filter((f) => existingFiles.has(f));

    let pool = eligible.filter((e) => !entry.sent.includes(e.file));
    if (pool.length === 0) {
      // Remise à zéro: nouveau cycle; éviter de retomber sur le dernier servi si pool > 1
      const lastSent = entry.sent[entry.sent.length - 1] ?? null;
      entry.sent = [];
      pool = eligible.filter((e) => e.file !== lastSent || eligible.length === 1);
      if (pool.length === 0) pool = eligible;
      log.info({ ruleId: rule.id }, 'Cycle anti-redite remis à zéro');
    }

    const pick = pool[Math.floor(Math.random() * pool.length)]!;
    // Consomme dès la tentative (succès ou échec), écriture immédiate
    entry.sent.push(pick.file);
    await this.schedules.saveRandomHistory(history);

    try {
      await this.dispatch(pick.message, `random:${rule.id}`);
    } catch (err) {
      log.error({ ruleId: rule.id, file: pick.file, err }, 'Échec envoi aléatoire');
    }
  }

  private static warnedToday = new Set<string>();

  // ---------- Envoi effectif ----------
  private async dispatch(
    msg: { title: string; body: string; tags: string[]; image_path: string | null; ephemeral: boolean; ttl_seconds: number | null },
    origin: string,
  ): Promise<void> {
    const imagePath = msg.image_path && (await this.images.existsByRelPath(msg.image_path)) ? msg.image_path : null;
    if (msg.image_path && !imagePath) {
      log.warn({ imagePath: msg.image_path, title: msg.title }, 'Image manquante à l\'envoi, envoi sans pièce jointe');
    }
    const notification: NotificationMessage = {
      title: msg.title,
      body: msg.body,
      imagePath,
      ephemeral: msg.ephemeral,
      ttlSeconds: msg.ttl_seconds,
    };
    const result = await this.channel.send(notification);
    if (result.success) {
      log.info({ title: msg.title, origin, rule: origin }, 'Notification envoyée');
    } else {
      log.error({ title: msg.title, origin, error: result.error }, 'Échec envoi notification');
    }
  }
}
