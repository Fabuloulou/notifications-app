/* GUI vanilla — 4 sections: Création, Bibliothèque, Planificateur, Réglages */
'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const state = {
  messages: [],
  tags: [],
  randomTags: [],
  editingFile: null,
  editingFixedId: null,
  editingRandomId: null,
};

const DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const TAG_RE = /^[A-Z][a-zA-Z0-9]+$/;

// ---------- Navigation ----------
$$('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    $$('.section').forEach((s) => s.classList.remove('active'));
    $('#section-' + btn.dataset.section).classList.add('active');
    if (btn.dataset.section === 'library') loadMessages();
    if (btn.dataset.section === 'scheduler') { loadFixed(); loadRandom(); loadMessageOptions(); }
    if (btn.dataset.section === 'settings') { loadSettings(); loadOrphans(); }
  });
});
$('#menuToggle').addEventListener('click', () => {
  const sb = $('#sidebar');
  sb.style.display = sb.style.display === 'none' ? 'flex' : 'none';
});

function toast(msg, isError) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = isError ? 'toast error' : 'toast';
  setTimeout(() => t.classList.add('hidden'), 3500);
  t.classList.remove('hidden');
}

async function api(path, options = {}) {
  const res = await fetch('/api' + path, {
    headers: options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {},
    ...options,
    body: options.body && !(options.body instanceof FormData) ? JSON.stringify(options.body) : options.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- Validation client ----------
const ALLOWED_TAGS = new Set(['b', 'i', 'u', 'font', 'a']);
function validateBodyClient(body) {
  if (!body.trim()) return 'Contenu obligatoire';
  if (new TextEncoder().encode(body).length > 1024) return 'Contenu max 1024 octets UTF-8';
  const tagRe = /<\/?([a-zA-Z]+)([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(body)) !== null) {
    const tag = m[1].toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return `Balise <${tag}> non autorisée`;
  }
  const stripped = body.replace(tagRe, '');
  if (stripped.includes('<') || stripped.includes('>')) return 'HTML malformé';
  return null;
}

// ---------- Durée de vie (saisie naturelle) ----------
const DURATION_UNITS = [
  ['j', 86400], ['jour', 86400], ['jours', 86400], ['d', 86400],
  ['h', 3600], ['heure', 3600], ['heures', 3600],
  ['min', 60], ['mins', 60], ['minute', 60], ['minutes', 60],
  ['s', 1], ['sec', 1], ['seconde', 1], ['secondes', 1],
];

/** "1h30", "2 jours", "45 min", "90" -> secondes (entier) ou null si illisible. */
function parseDuration(str) {
  let input = str.trim().toLowerCase().replace(/,/g, '.');
  if (!input) return null;
  // Nombre seul = secondes
  if (/^\d+$/.test(input)) return parseInt(input, 10);
  // Format compact "1h30" -> "1h 30min" (le nombre nu après 'h' vaut des minutes)
  input = input.replace(/(\d)h(\d{1,2})(?![a-z0-9])/g, '$1h $2min');
  let total = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)\s*([a-zàâéèêëîïôùûç]+)/g;
  let m;
  let consumed = '';
  while ((m = re.exec(input)) !== null) {
    const unit = DURATION_UNITS.find(([u]) => u === m[2]);
    if (!unit) return null;
    total += parseFloat(m[1]) * unit[1];
    consumed += m[0];
    matched = true;
  }
  if (!matched) return null;
  // Vérifie que toute la chaîne a été consommée (hors espaces)
  if (consumed.replace(/\s/g, '') !== input.replace(/\s/g, '')) return null;
  return Math.round(total);
}

/** 3600 -> "1h", 5400 -> "1h30", 90 -> "1min30s", 86400 -> "1j". */
function formatDuration(sec) {
  if (sec == null || !Number.isInteger(sec)) return '';
  let rest = sec;
  const parts = [];
  const j = Math.floor(rest / 86400); if (j) { parts.push(j + 'j'); rest -= j * 86400; }
  const h = Math.floor(rest / 3600); if (h) { parts.push(h + 'h'); rest -= h * 3600; }
  const m = Math.floor(rest / 60); if (m) { parts.push(m + 'min'); rest -= m * 60; }
  if (rest || parts.length === 0) parts.push(rest + 's');
  return parts.join('');
}

function refreshTtlHint() {
  const hint = $('#ttlHint');
  const secs = parseDuration($('#ttl').value);
  if (secs === null) {
    hint.textContent = 'Format attendu : ex. 30 min, 1h, 2h30, 1 jour';
  } else {
    hint.textContent = `= ${secs} s`;
  }
}
$('#ttl').addEventListener('input', refreshTtlHint);

// ---------- Tags existants ----------
async function loadTags() {
  try {
    const tags = await api('/tags');
    const dl = $('#existingTags');
    dl.innerHTML = '';
    tags.forEach((t) => {
      const o = document.createElement('option');
      o.value = t;
      dl.appendChild(o);
    });
  } catch (err) { /* datalist vide si l'API échoue */ }
}

// ---------- Formulaire message ----------
function refreshCounts() {
  $('#titleCount').textContent = $('#title').value.length;
  $('#bodyCount').textContent = new TextEncoder().encode($('#body').value).length;
  $('#bodyPreview').innerHTML = $('#body').value;
}
$('#title').addEventListener('input', refreshCounts);
$('#body').addEventListener('input', refreshCounts);

$$('.toolbar button').forEach((b) => {
  b.addEventListener('click', () => {
    const ta = $('#body');
    const tag = b.dataset.tag;
    const start = ta.selectionStart, end = ta.selectionEnd;
    const sel = ta.value.slice(start, end);
    let wrap;
    if (tag === 'font') wrap = [`<font color="#e74c3c">`, '</font>'];
    else if (tag === 'a') wrap = ['<a href="https://">', '</a>'];
    else wrap = [`<${tag}>`, `</${tag}>`];
    ta.value = ta.value.slice(0, start) + wrap[0] + sel + wrap[1] + ta.value.slice(end);
    ta.focus();
    refreshCounts();
  });
});

$('#image').addEventListener('change', () => {
  const f = $('#image').files[0];
  const prev = $('#imagePreview');
  prev.innerHTML = '';
  if (!f) return;
  if (f.size > 5 * 1024 * 1024) { toast('Image > 5 Mo', true); $('#image').value = ''; return; }
  const url = URL.createObjectURL(f);
  prev.innerHTML = `<img src="${url}" alt="aperçu">`;
});

$('#addTag').addEventListener('click', () => {
  const v = $('#tagInput').value.trim();
  if (!TAG_RE.test(v)) { toast('Tag invalide (PascalCase requis)', true); return; }
  if (!state.tags.includes(v)) state.tags.push(v);
  $('#tagInput').value = '';
  renderTags();
});
$('#tagInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#addTag').click(); } });

function renderTags() {
  $('#tagList').innerHTML = '';
  state.tags.forEach((t) => {
    const el = document.createElement('span');
    el.className = 'tag';
    el.textContent = t;
    el.addEventListener('click', () => { state.tags = state.tags.filter((x) => x !== t); renderTags(); });
    $('#tagList').appendChild(el);
  });
}

$('#ephemeral').addEventListener('change', () => {
  $('#ttlField').classList.toggle('hidden', !$('#ephemeral').checked);
});

function resetForm() {
  state.editingFile = null;
  $('#editFile').value = '';
  $('#messageForm').reset();
  state.tags = [];
  renderTags();
  $('#imagePreview').innerHTML = '';
  $('#formTitle').textContent = 'Nouveau message';
  $('#submitBtn').textContent = 'Enregistrer';
  $('#cancelEdit').classList.add('hidden');
  $('#ttlField').classList.add('hidden');
  $('#formError').textContent = '';
  refreshCounts();
  refreshTtlHint();
}
$('#cancelEdit').addEventListener('click', resetForm);

$('#messageForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('#formError');
  errEl.textContent = '';
  const title = $('#title').value.trim();
  const body = $('#body').value;
  if (!title) { errEl.textContent = 'Titre obligatoire'; return; }
  if (title.length > 250) { errEl.textContent = 'Titre max 250 caractères'; return; }
  const bodyErr = validateBodyClient(body);
  if (bodyErr) { errEl.textContent = bodyErr; return; }
  if (state.tags.length === 0) { errEl.textContent = 'Au moins un tag requis'; return; }
  const ephemeral = $('#ephemeral').checked;
  let ttl = null;
  if (ephemeral) {
    ttl = parseDuration($('#ttl').value);
    if (ttl === null) { errEl.textContent = 'Durée illisible — ex: 30 min, 1h, 2h30, 1 jour'; return; }
    if (ttl < 60 || ttl > 86400) { errEl.textContent = 'Durée de vie entre 60 s (1 min) et 86400 s (24 h) requise'; return; }
  }
  const payload = { title, body, tags: state.tags, ephemeral, ttl_seconds: ttl };

  try {
    let result;
    if (state.editingFile) {
      result = await api('/messages/' + encodeURIComponent(state.editingFile), { method: 'PUT', body: payload });
    } else {
      result = await api('/messages', { method: 'POST', body: payload });
    }
    // Upload image si sélectionnée
    const imgFile = $('#image').files[0];
    if (imgFile) {
      const fd = new FormData();
      fd.append('image', imgFile);
      await api('/messages/' + encodeURIComponent(result.file) + '/image', { method: 'POST', body: fd });
    }
    toast('Message enregistré');
    resetForm();
    loadMessages();
    loadTags();
  } catch (err) {
    errEl.textContent = err.message;
  }
});

// ---------- Bibliothèque ----------
async function loadMessages() {
  try {
    state.messages = await api('/messages');
    renderMessagesTable();
  } catch (err) { toast(err.message, true); }
}

function renderMessagesTable() {
  const q = ($('#searchBox').value || '').toLowerCase();
  const tbody = $('#messagesTable tbody');
  tbody.innerHTML = '';
  state.messages
    .filter((e) => {
      if (!q) return true;
      const m = e.message;
      return [m.title, m.tags.join(' '), m.body.replace(/<[^>]+>/g, '')]
        .join(' ').toLowerCase().includes(q);
    })
    .forEach((e) => {
      const tr = document.createElement('tr');
      const tags = e.message.tags.map((t) => `<span class="badge">${t}</span>`).join(' ');
      tr.innerHTML = `
        <td>${escapeHtml(e.message.title)}</td>
        <td>${tags}</td>
        <td>${e.message.image_path ? '🖼️' : '—'}</td>
        <td>${e.message.ephemeral ? `TTL ${e.message.ttl_seconds}s` : 'non'}</td>
        <td class="row-actions">
          <button data-act="edit">Modifier</button>
          <button data-act="dup">Dupliquer</button>
          <button data-act="del">Supprimer</button>
        </td>`;
      tr.querySelector('[data-act=edit]').addEventListener('click', () => editMessage(e));
      tr.querySelector('[data-act=dup]').addEventListener('click', () => duplicateMessage(e));
      tr.querySelector('[data-act=del]').addEventListener('click', async () => {
        if (!confirm(`Supprimer « ${e.message.title} » et son image ?`)) return;
        try { await api('/messages/' + encodeURIComponent(e.file), { method: 'DELETE' }); toast('Supprimé'); loadMessages(); loadTags(); }
        catch (err) { toast(err.message, true); }
      });
      tbody.appendChild(tr);
    });
}
$('#searchBox').addEventListener('input', renderMessagesTable);

function editMessage(e) {
  state.editingFile = e.file;
  $('#editFile').value = e.file;
  $('#formTitle').textContent = 'Modifier : ' + e.message.title;
  $('#submitBtn').textContent = 'Mettre à jour';
  $('#cancelEdit').classList.remove('hidden');
  $('#title').value = e.message.title;
  $('#body').value = e.message.body;
  state.tags = [...e.message.tags];
  renderTags();
  $('#ephemeral').checked = e.message.ephemeral;
  $('#ttl').value = formatDuration(e.message.ttl_seconds ?? 3600) || '1h';
  refreshTtlHint();
  $('#ttlField').classList.toggle('hidden', !e.message.ephemeral);
  $('#imagePreview').innerHTML = e.message.image_path
    ? `<img src="/api/messages/${encodeURIComponent(e.file)}/image" alt="image">` : '';
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.section === 'create'));
  $$('.section').forEach((s) => s.classList.toggle('active', s.id === 'section-create'));
  refreshCounts();
  window.scrollTo({ top: 0 });
}

function duplicateMessage(e) {
  state.editingFile = null;
  $('#formTitle').textContent = 'Nouveau message (copie)';
  $('#submitBtn').textContent = 'Enregistrer';
  $('#cancelEdit').classList.remove('hidden');
  $('#title').value = e.message.title + ' (copie)';
  $('#body').value = e.message.body;
  state.tags = [...e.message.tags];
  renderTags();
  $('#ephemeral').checked = e.message.ephemeral;
  $('#ttl').value = formatDuration(e.message.ttl_seconds ?? 3600) || '1h';
  refreshTtlHint();
  $('#ttlField').classList.toggle('hidden', !e.message.ephemeral);
  $('#imagePreview').innerHTML = '';
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.section === 'create'));
  $$('.section').forEach((s) => s.classList.toggle('active', s.id === 'section-create'));
  refreshCounts();
  window.scrollTo({ top: 0 });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- Planificateur: heure fixe ----------
async function loadMessageOptions() {
  const sel = $('#fixedMessageFile');
  sel.innerHTML = '';
  state.messages = await api('/messages');
  state.messages.forEach((e) => {
    const o = document.createElement('option');
    o.value = e.file;
    o.textContent = e.message.title;
    sel.appendChild(o);
  });
}

const fixedDaysBox = $('#fixedDays');
DAYS.forEach((d, i) => {
  const l = document.createElement('label');
  l.innerHTML = `<input type="checkbox" value="${i}"> ${d}`;
  fixedDaysBox.appendChild(l);
});
$('#fixedRecurrence').addEventListener('change', () => {
  $('#fixedDaysWrap').classList.toggle('hidden', $('#fixedRecurrence').value !== 'WEEKLY');
});

async function loadFixed() {
  const rules = await api('/fixed-schedule');
  const tbody = $('#fixedTable tbody');
  tbody.innerHTML = '';
  rules.forEach((r) => {
    const tr = document.createElement('tr');
    const msg = state.messages.find((m) => m.file === r.message_file);
    tr.innerHTML = `
      <td>${escapeHtml(msg ? msg.message.title : r.message_file)}</td>
      <td>${r.time}</td>
      <td>${r.recurrence}</td>
      <td>${r.days.length ? r.days.map((d) => DAYS[d]).join(',') : '—'}</td>
      <td><span class="badge ${r.enabled ? 'on' : 'off'}">${r.enabled ? 'ON' : 'OFF'}</span></td>
      <td class="row-actions">
        <button data-act="toggle">${r.enabled ? 'Désactiver' : 'Activer'}</button>
        <button data-act="edit">Modifier</button>
        <button data-act="del">Supprimer</button>
      </td>`;
    tr.querySelector('[data-act=toggle]').addEventListener('click', async () => {
      r.enabled = !r.enabled;
      try { await api('/fixed-schedule/' + r.id, { method: 'PUT', body: r }); loadFixed(); } catch (err) { toast(err.message, true); }
    });
    tr.querySelector('[data-act=edit]').addEventListener('click', () => {
      state.editingFixedId = r.id;
      $('#fixedId').value = r.id;
      $('#fixedMessageFile').value = r.message_file;
      $('#fixedTime').value = r.time;
      $('#fixedRecurrence').value = r.recurrence;
      $('#fixedDaysWrap').classList.toggle('hidden', r.recurrence !== 'WEEKLY');
      $$('#fixedDays input').forEach((c) => { c.checked = r.days.includes(parseInt(c.value, 10)); });
    });
    tr.querySelector('[data-act=del]').addEventListener('click', async () => {
      if (!confirm('Supprimer cette règle ?')) return;
      try { await api('/fixed-schedule/' + r.id, { method: 'DELETE' }); loadFixed(); } catch (err) { toast(err.message, true); }
    });
    tbody.appendChild(tr);
  });
}

$('#fixedCancel').addEventListener('click', () => { state.editingFixedId = null; $('#fixedForm').reset(); $('#fixedId').value = ''; });

$('#fixedForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('#fixedError');
  errEl.textContent = '';
  const recurrence = $('#fixedRecurrence').value;
  const days = recurrence === 'WEEKLY' ? $$('#fixedDays input:checked').map((c) => parseInt(c.value, 10)) : [];
  if (recurrence === 'WEEKLY' && days.length === 0) { errEl.textContent = 'Sélectionnez au moins un jour'; return; }
  const payload = {
    message_file: $('#fixedMessageFile').value,
    enabled: true,
    time: $('#fixedTime').value,
    recurrence,
    days,
  };
  try {
    if (state.editingFixedId) {
      await api('/fixed-schedule/' + state.editingFixedId, { method: 'PUT', body: { ...payload, id: state.editingFixedId } });
    } else {
      await api('/fixed-schedule', { method: 'POST', body: payload });
    }
    toast('Règle enregistrée');
    state.editingFixedId = null;
    $('#fixedForm').reset();
    loadFixed();
  } catch (err) { errEl.textContent = err.message; }
});

// ---------- Planificateur: aléatoire ----------
$('#addRandomTag').addEventListener('click', () => {
  const v = $('#randomTagInput').value.trim();
  if (!TAG_RE.test(v)) { toast('Tag invalide (PascalCase requis)', true); return; }
  if (!state.randomTags.includes(v)) state.randomTags.push(v);
  $('#randomTagInput').value = '';
  renderRandomTags();
});
function renderRandomTags() {
  $('#randomTagList').innerHTML = '';
  state.randomTags.forEach((t) => {
    const el = document.createElement('span');
    el.className = 'tag';
    el.textContent = t;
    el.addEventListener('click', () => { state.randomTags = state.randomTags.filter((x) => x !== t); renderRandomTags(); });
    $('#randomTagList').appendChild(el);
  });
}

function buildWeekdaysEditor(values) {
  const box = $('#weekdaysEditor');
  box.innerHTML = '';
  for (let i = 0; i < 7; i++) {
    const v = values ? values[String(i)] : { active: false, start: '09:00', end: '18:00', count: 1 };
    const card = document.createElement('div');
    card.className = 'weekday-card';
    card.innerHTML = `
      <label><input type="checkbox" data-day="${i}" data-f="active" ${v.active ? 'checked' : ''}> ${DAYS[i]}</label>
      <label>Début <input type="time" data-day="${i}" data-f="start" value="${v.start}"></label>
      <label>Fin <input type="time" data-day="${i}" data-f="end" value="${v.end}"></label>
      <label>Nb envois <input type="number" data-day="${i}" data-f="count" min="1" max="20" value="${v.count}"></label>`;
    box.appendChild(card);
  }
}
buildWeekdaysEditor(null);

async function loadRandom() {
  const rules = await api('/random-schedule');
  const tbody = $('#randomTable tbody');
  tbody.innerHTML = '';
  rules.forEach((r) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(r.name)}</td>
      <td>${r.tags.map((t) => `<span class="badge">${t}</span>`).join(' ')}</td>
      <td><span class="badge ${r.enabled ? 'on' : 'off'}">${r.enabled ? 'ON' : 'OFF'}</span></td>
      <td class="row-actions">
        <button data-act="toggle">${r.enabled ? 'Désactiver' : 'Activer'}</button>
        <button data-act="edit">Modifier</button>
        <button data-act="del">Supprimer</button>
      </td>`;
    tr.querySelector('[data-act=toggle]').addEventListener('click', async () => {
      r.enabled = !r.enabled;
      try { await api('/random-schedule/' + r.id, { method: 'PUT', body: r }); loadRandom(); } catch (err) { toast(err.message, true); }
    });
    tr.querySelector('[data-act=edit]').addEventListener('click', () => {
      state.editingRandomId = r.id;
      $('#randomId').value = r.id;
      $('#randomName').value = r.name;
      state.randomTags = [...r.tags];
      renderRandomTags();
      buildWeekdaysEditor(r.weekdays);
    });
    tr.querySelector('[data-act=del]').addEventListener('click', async () => {
      if (!confirm('Supprimer cette règle ?')) return;
      try { await api('/random-schedule/' + r.id, { method: 'DELETE' }); loadRandom(); } catch (err) { toast(err.message, true); }
    });
    tbody.appendChild(tr);
  });
}

$('#randomCancel').addEventListener('click', () => {
  state.editingRandomId = null;
  $('#randomForm').reset();
  state.randomTags = [];
  renderRandomTags();
  buildWeekdaysEditor(null);
});

$('#randomForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('#randomError');
  errEl.textContent = '';
  if (state.randomTags.length === 0) { errEl.textContent = 'Au moins un tag requis'; return; }
  const weekdays = {};
  for (let i = 0; i < 7; i++) {
    const card = $(`#weekdaysEditor .weekday-card:nth-child(${i + 1})`);
    const get = (f) => card.querySelector(`[data-f="${f}"]`);
    weekdays[String(i)] = {
      active: get('active').checked,
      start: get('start').value,
      end: get('end').value,
      count: parseInt(get('count').value, 10) || 0,
    };
    if (weekdays[String(i)].active) {
      if (weekdays[String(i)].count < 1 || weekdays[String(i)].count > 20) { errEl.textContent = `Jour ${DAYS[i]}: count entre 1 et 20`; return; }
      if (weekdays[String(i)].start >= weekdays[String(i)].end) { errEl.textContent = `Jour ${DAYS[i]}: start < end requis`; return; }
    }
  }
  const payload = { name: $('#randomName').value.trim(), tags: state.randomTags, enabled: true, weekdays };
  try {
    if (state.editingRandomId) {
      await api('/random-schedule/' + state.editingRandomId, { method: 'PUT', body: { ...payload, id: state.editingRandomId } });
    } else {
      await api('/random-schedule', { method: 'POST', body: payload });
    }
    toast('Règle enregistrée');
    state.editingRandomId = null;
    $('#randomForm').reset();
    state.randomTags = [];
    renderRandomTags();
    buildWeekdaysEditor(null);
    loadRandom();
  } catch (err) { errEl.textContent = err.message; }
});

// ---------- Réglages ----------
async function loadSettings() {
  try {
    const s = await api('/settings');
    $('#priority').value = String(s.priority);
    $('#sound').value = s.sound;
  } catch (err) { toast(err.message, true); }
}
$('#settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/settings', { method: 'PUT', body: { priority: parseInt($('#priority').value, 10), sound: $('#sound').value } });
    toast('Réglages enregistrés');
  } catch (err) { $('#settingsError').textContent = err.message; }
});

async function loadOrphans() {
  try {
    const orphans = await api('/orphans');
    const ul = $('#orphansList');
    ul.innerHTML = orphans.length ? orphans.map((o) => `<li>${escapeHtml(o)}</li>`).join('') : '<li>Aucune</li>';
  } catch (err) { toast(err.message, true); }
}

// ---------- Init ----------
resetForm();
loadMessages();
loadTags();
