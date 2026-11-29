import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MessageSchema,
  FixedRuleSchema,
  RandomRuleSchema,
  SettingsSchema,
  validateHtmlBody,
  timeToMinutes,
  minutesToTime,
} from '../src/validation/schemas.js';
import { SchedulerEngine } from '../src/scheduler/SchedulerEngine.js';
import { detectImageKind, MAX_IMAGE_BYTES } from '../src/storage/ImageStore.js';
import { MessageStore } from '../src/storage/MessageStore.js';

// ---------- Validation HTML ----------
test('validateHtmlBody accepte les balises autorisées', () => {
  assert.deepEqual(validateHtmlBody('<b>gras</b> <i>ital</i> <u>soul</u> <font color="#ff0000">rouge</font> <a href="https://x.fr">lien</a>'), { ok: true });
});
test('validateHtmlBody rejette les balises non autorisées', () => {
  assert.equal(validateHtmlBody('<script>alert(1)</script>').ok, false);
  assert.equal(validateHtmlBody('<img src="x">').ok, false);
  assert.equal(validateHtmlBody('<div>test</div>').ok, false);
});
test('validateHtmlBody rejette > 1024 octets UTF-8', () => {
  const big = 'é'.repeat(600); // 2 octets chacun = 1200
  assert.equal(validateHtmlBody(big).ok, false);
});
test('validateHtmlBody rejette href non http(s)', () => {
  assert.equal(validateHtmlBody('<a href="javascript:alert(1)">x</a>').ok, false);
});

// ---------- Schéma message ----------
test('MessageSchema valide un message conforme', () => {
  const m = MessageSchema.parse({
    title: 'Titre', body: '<b>ok</b>', tags: ['CultureGenerale'],
    image_path: null, ephemeral: false, ttl_seconds: null,
  });
  assert.equal(m.tags[0], 'CultureGenerale');
});
test('MessageSchema rejette un tag non PascalCase', () => {
  assert.throws(() => MessageSchema.parse({
    title: 't', body: 'b', tags: ['culture generale'], image_path: null, ephemeral: false, ttl_seconds: null,
  }));
});
test('MessageSchema exige ttl si ephemeral', () => {
  assert.throws(() => MessageSchema.parse({
    title: 't', body: 'b', tags: ['Aa'], image_path: null, ephemeral: true, ttl_seconds: null,
  }));
  const ok = MessageSchema.parse({
    title: 't', body: 'b', tags: ['Aa'], image_path: null, ephemeral: true, ttl_seconds: 3600,
  });
  assert.equal(ok.ttl_seconds, 3600);
});
test('MessageSchema rejette ttl hors bornes', () => {
  assert.throws(() => MessageSchema.parse({
    title: 't', body: 'b', tags: ['Aa'], image_path: null, ephemeral: true, ttl_seconds: 10,
  }));
});

// ---------- Fixed schedule ----------
test('FixedRuleSchema: WEEKLY exige days non vide', () => {
  assert.throws(() => FixedRuleSchema.parse({
    id: crypto.randomUUID(), message_file: 'A_001.json', enabled: true, time: '08:00', recurrence: 'WEEKLY', days: [],
  }));
});
test('FixedRuleSchema: ONCE exige days vide', () => {
  assert.throws(() => FixedRuleSchema.parse({
    id: crypto.randomUUID(), message_file: 'A_001.json', enabled: true, time: '08:00', recurrence: 'ONCE', days: [1],
  }));
});

// ---------- Random schedule ----------
const validWeekdays = () => Object.fromEntries(
  Array.from({ length: 7 }, (_, i) => [String(i), i === 1
    ? { active: true, start: '18:00', end: '22:00', count: 2 }
    : { active: false, start: '00:00', end: '00:00', count: 0 }])
);
test('RandomRuleSchema: start < end requis si active', () => {
  const wd = validWeekdays();
  wd['1'] = { active: true, start: '22:00', end: '18:00', count: 2 };
  assert.throws(() => RandomRuleSchema.parse({
    id: crypto.randomUUID(), name: 'test', tags: ['Aa'], enabled: true, weekdays: wd,
  }));
});
test('RandomRuleSchema: count 1..20 si active', () => {
  const wd = validWeekdays();
  wd['1'] = { active: true, start: '18:00', end: '22:00', count: 25 };
  assert.throws(() => RandomRuleSchema.parse({
    id: crypto.randomUUID(), name: 'test', tags: ['Aa'], enabled: true, weekdays: wd,
  }));
});

// ---------- Settings ----------
test('SettingsSchema interdit priority=2 (emergency)', () => {
  assert.throws(() => SettingsSchema.parse({ priority: 2, sound: '' }));
  assert.deepEqual(SettingsSchema.parse({ priority: -2, sound: 'bike' }), { priority: -2, sound: 'bike' });
});

// ---------- Calcul des heures déterministes (section 3.2) ----------
test('computeSendTimes: count=1 -> [start]', () => {
  assert.deepEqual(SchedulerEngine.computeSendTimes('10:00', '20:00', 1), ['10:00']);
});
test('computeSendTimes: exemple spec samedi 10:00-20:00 count=4', () => {
  assert.deepEqual(
    SchedulerEngine.computeSendTimes('10:00', '20:00', 4),
    ['10:00', '13:20', '16:40', '20:00'],
  );
});
test('computeSendTimes: aucune heure ne dépasse end', () => {
  const times = SchedulerEngine.computeSendTimes('08:00', '09:00', 5);
  for (const t of times) assert.ok(timeToMinutes(t) <= timeToMinutes('09:00'));
});
test('computeSendTimes: count=2 -> start et end', () => {
  assert.deepEqual(SchedulerEngine.computeSendTimes('18:00', '22:00', 2), ['18:00', '22:00']);
});

// ---------- Utilitaires temps ----------
test('timeToMinutes / minutesToTime', () => {
  assert.equal(timeToMinutes('08:30'), 510);
  assert.equal(minutesToTime(510), '08:30');
  assert.equal(minutesToTime(0), '00:00');
});

// ---------- Magic bytes ----------
test('detectImageKind: JPEG et PNG', () => {
  assert.equal(detectImageKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00])), 'jpeg');
  assert.equal(detectImageKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])), 'png');
  assert.equal(detectImageKind(Buffer.from([0x00, 0x01, 0x02, 0x03])), null);
});
test('MAX_IMAGE_BYTES = 5 Mo', () => {
  assert.equal(MAX_IMAGE_BYTES, 5 * 1024 * 1024);
});

// ---------- Nommage des fichiers ----------
test('MessageStore.fileNameFor / parseFileName', () => {
  const f = MessageStore.fileNameFor(['CultureGenerale', 'Citation'], 12);
  assert.equal(f, 'CultureGenerale_Citation_012.json');
  const parsed = MessageStore.parseFileName(f);
  assert.deepEqual(parsed, { tags: ['CultureGenerale', 'Citation'], seq: 12 });
});
