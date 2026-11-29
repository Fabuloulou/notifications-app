import { z } from 'zod';

/**
 * Validation stricte des schémas de données (section 2.1, 3.1, 3.2, 4.3).
 * Tout champ additionnel non spécifié est rejeté (strict).
 */

/** Tag PascalCase: `^[A-Z][a-zA-Z0-9]+$` */
export const TagSchema = z
  .string()
  .regex(/^[A-Z][a-zA-Z0-9]+$/, 'Tag invalide: PascalCase requis (ex: CultureGenerale)');

/** Titre: obligatoire, 1..250 caractères. */
export const TitleSchema = z.string().min(1, 'Titre obligatoire').max(250, 'Titre max 250 caractères');

/**
 * Corps HTML: 1..1024 caractères UTF-8. Seules les balises
 * <b>, <i>, <u>, <font color="...">, <a href="..."> sont autorisées.
 * Validation whitelist stricte côté serveur (section 4.1).
 */
const ALLOWED_TAGS = new Set(['b', 'i', 'u', 'font', 'a']);
const TAG_RE = /<\/?([a-zA-Z]+)([^>]*)>/g;
const ATTR_RE = /([a-zA-Z-]+)\s*=\s*"([^"]*)"/g;

export function validateHtmlBody(body: string): { ok: true } | { ok: false; error: string } {
  if (body.length < 1) return { ok: false, error: 'Contenu obligatoire' };
  if (Buffer.byteLength(body, 'utf8') > 1024) return { ok: false, error: 'Contenu max 1024 octets UTF-8' };

  // Détecte toute balise non whitelistée
  let m: RegExpExecArray | null;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(body)) !== null) {
    const tag = m[1]!.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      return { ok: false, error: `Balise <${tag}> non autorisée` };
    }
    // Attributs autorisés: uniquement color sur <font>, href sur <a>
    const attrs = m[2] ?? '';
    ATTR_RE.lastIndex = 0;
    let a: RegExpExecArray | null;
    while ((a = ATTR_RE.exec(attrs)) !== null) {
      const name = a[1]!.toLowerCase();
      const value = a[2] ?? '';
      if (tag === 'font' && name === 'color') {
        if (!/^#[0-9a-fA-F]{3,8}$/.test(value) && !/^[a-zA-Z]+$/.test(value)) {
          return { ok: false, error: `Attribut color="${value}" invalide` };
        }
        continue;
      }
      if (tag === 'a' && name === 'href') {
        if (!/^https?:\/\/.+/.test(value)) {
          return { ok: false, error: `href="${value}" invalide (http/https requis)` };
        }
        continue;
      }
      return { ok: false, error: `Attribut ${name} non autorisé sur <${tag}>` };
    }
    // Aucun attribut brut hors pattern key="value"
    const stripped = attrs.replace(ATTR_RE, '').trim();
    if (stripped.length > 0) {
      return { ok: false, error: `Attribut non reconnu sur <${tag}>: "${stripped}"` };
    }
  }
  // Détecte les "<" orphelins non suivis d'une balise valide
  const withoutTags = body.replace(TAG_RE, '');
  if (withoutTags.includes('<') || withoutTags.includes('>')) {
    return { ok: false, error: 'HTML malformé détecté' };
  }
  return { ok: true };
}

export const BodySchema = z
  .string()
  .min(1, 'Contenu obligatoire')
  .max(1024 * 4, 'Contenu trop long') // borne haute avant vérification octets
  .superRefine((val, ctx) => {
    const res = validateHtmlBody(val);
    if (!res.ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: res.error });
    else if (Buffer.byteLength(val, 'utf8') > 1024) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Contenu max 1024 octets UTF-8' });
    }
  });

/** Objet de base d'un message (strict: champs additionnels rejetés). */
const MessageBaseSchema = z
  .object({
    title: TitleSchema,
    body: BodySchema,
    tags: z.array(TagSchema).min(1, 'Au moins un tag requis'),
    image_path: z.string().nullable(),
    ephemeral: z.boolean(),
    ttl_seconds: z.number().int().min(60).max(86400).nullable(),
  })
  .strict();

/** Cohérence ephemeral / ttl_seconds. */
function ephemeralRefinement(
  val: { ephemeral: boolean; ttl_seconds: number | null },
  ctx: z.RefinementCtx,
): void {
  if (val.ephemeral && val.ttl_seconds === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ttl_seconds'], message: 'ttl_seconds requis si ephemeral=true' });
  }
  if (!val.ephemeral && val.ttl_seconds !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ttl_seconds'], message: 'ttl_seconds doit être null si ephemeral=false' });
  }
}

/** Schéma d'un message de bibliothèque (fichier JSON individuel). */
export const MessageSchema = MessageBaseSchema.superRefine(ephemeralRefinement);

export type Message = z.infer<typeof MessageBaseSchema>;

/** Formulaire de création/édition (image_path optionnel, géré séparément). */
export const MessageInputSchema = MessageBaseSchema.omit({ image_path: true })
  .extend({ image_path: z.string().nullable().optional() })
  .superRefine(ephemeralRefinement);
export type MessageInput = z.infer<typeof MessageInputSchema>;

/** Format HH:mm 24h. */
export const TimeHHmmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format HH:mm requis');

/** Recurrence heure fixe. */
export const RecurrenceSchema = z.enum(['ONCE', 'DAILY', 'WEEKLY']);

/** Règle d'envoi à heure fixe (fixed_schedule.json). */
export const FixedRuleSchema = z
  .object({
    id: z.string().uuid(),
    message_file: z.string().regex(/\.json$/, 'message_file doit être un .json'),
    enabled: z.boolean(),
    time: TimeHHmmSchema,
    recurrence: RecurrenceSchema,
    days: z.array(z.number().int().min(0).max(6)).max(7),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.recurrence === 'WEEKLY' && val.days.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['days'], message: 'days non vide requis pour WEEKLY' });
    }
    if (val.recurrence !== 'WEEKLY' && val.days.length > 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['days'], message: 'days doit être vide pour ONCE/DAILY' });
    }
  });
export type FixedRule = z.infer<typeof FixedRuleSchema>;
export const FixedScheduleSchema = z.array(FixedRuleSchema);

/** Entrée jour par jour d'une règle aléatoire. */
export const WeekdaySlotSchema = z
  .object({
    active: z.boolean(),
    start: TimeHHmmSchema,
    end: TimeHHmmSchema,
    count: z.number().int().min(0).max(20),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.active) {
      if (val.count < 1 || val.count > 20) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['count'], message: 'count entre 1 et 20 requis si active' });
      }
      if (timeToMinutes(val.start) >= timeToMinutes(val.end)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['end'], message: 'start < end requis si active' });
      }
    }
  });
export type WeekdaySlot = z.infer<typeof WeekdaySlotSchema>;

/** Règle de planification aléatoire par thème (random_schedule.json). */
export const RandomRuleSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(100),
    tags: z.array(TagSchema).min(1),
    enabled: z.boolean(),
    weekdays: z
      .object({
        '0': WeekdaySlotSchema,
        '1': WeekdaySlotSchema,
        '2': WeekdaySlotSchema,
        '3': WeekdaySlotSchema,
        '4': WeekdaySlotSchema,
        '5': WeekdaySlotSchema,
        '6': WeekdaySlotSchema,
      })
      .strict(),
  })
  .strict();
export type RandomRule = z.infer<typeof RandomRuleSchema>;
export const RandomScheduleSchema = z.array(RandomRuleSchema);

/** Entrée d'historique anti-redite (random_history.json). */
export const RandomHistoryEntrySchema = z
  .object({
    rule_id: z.string().uuid(),
    sent: z.array(z.string()),
  })
  .strict();
export type RandomHistoryEntry = z.infer<typeof RandomHistoryEntrySchema>;
export const RandomHistorySchema = z.array(RandomHistoryEntrySchema);

/** Réglages globaux (settings.json). Valeurs: priority -2..1 (2 interdit), sound string. */
export const SettingsSchema = z
  .object({
    priority: z.union([z.literal(-2), z.literal(-1), z.literal(0), z.literal(1)]),
    sound: z.string(),
  })
  .strict();
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = { priority: 0, sound: '' };

/** Utilitaire: "HH:mm" -> minutes depuis minuit. */
export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':') as [string, string];
  return parseInt(h, 10) * 60 + parseInt(m, 10);
}

/** Utilitaire: minutes depuis minuit -> "HH:mm". */
export function minutesToTime(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
