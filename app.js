import { getAllSongs, putSong, removeSong, seedIfNeeded, emptySong, uid } from './storage.js';
import { COVER_PRESETS, renderGeneratedCover, cropImageToDataUrl, loadImage, dataUrlToBytes } from './artwork.js';
import { tagMp3 } from './id3.js';
import { downloadBlob, shareOrDownload, shareTextOrCopy, canShareFiles } from './share.js';

const $ = (id) => document.getElementById(id);
const EMPTY_COVER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#212839"/><path d="M40 72V28l34-7v44" fill="none" stroke="#767f96" stroke-width="4"/><circle cx="33" cy="72" r="8" fill="#767f96"/><circle cx="67" cy="65" r="8" fill="#767f96"/></svg>');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (s) => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};
const fmtBytes = (n) => {
  if (!n) return '—';
  return n > 1024 * 1024 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.round(n / 1024)} КБ`;
};
const fmtDate = (ts) => ts ? new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

let songs = [];
let currentId = null;
let draft = null;
let dirty = false;
let saveTimer = null;
let activeTab = 'library';
let layoutMode = localStorage.getItem('trekstudio_layout') || 'auto';
let effectiveLayout = 'desktop';
let audioUrl = null;
let toastTimer = null;
let confirmResolve = null;

const studio = {
  tab: 'upload',
  image: null,
  objectUrl: null,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  dragging: false,
  startX: 0,
  startY: 0,
};
const generator = { color1: '#ff7a59', color2: '#6c5ce7', pattern: 'rings', text: '' };

/* ============================================================
   Adaptive layout
   ============================================================ */
function computeEffectiveLayout() {
  if (layoutMode !== 'auto') return layoutMode;
  if (window.innerWidth < 700) return 'mobile';
  if (window.innerWidth < 1100) return 'tablet';
  return 'desktop';
}

function applyLayout() {
  const next = computeEffectiveLayout();
  if (next !== effectiveLayout) {
    effectiveLayout = next;
    stopAudio();
    if (next === 'mobile') activeTab = 'library';
  }
  document.body.dataset.effective = next;
  const labels = { desktop: 'ПК', tablet: 'Планшет', mobile: 'Телефон' };
  $('layoutLabel').textContent = labels[next] + (layoutMode === 'auto' ? '' : ' (фикс.)');
  document.querySelectorAll('#layoutSwitch button').forEach((b) => {
    b.classList.toggle('active', b.dataset.layoutMode === layoutMode);
  });
  syncTabs();
}

function setTab(tab) {
  activeTab = tab;
  syncTabs();
}

function syncTabs() {
  document.body.dataset.tab = activeTab;
  $('libraryPanel').classList.toggle('tab-active', activeTab === 'library');
  $('editorPanel').classList.toggle('tab-active', activeTab === 'editor');
  $('previewPanel').classList.toggle('tab-active', activeTab === 'preview');
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === activeTab));
}

/* ============================================================
   Toast / confirm
   ============================================================ */
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

function askConfirm(title, text, okLabel = 'Удалить') {
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmOk').textContent = okLabel;
  $('confirmModal').hidden = false;
  return new Promise((resolve) => { confirmResolve = resolve; });
}

function closeConfirm(result) {
  $('confirmModal').hidden = true;
  if (confirmResolve) { confirmResolve(result); confirmResolve = null; }
}

/* ============================================================
   Library & selection
   ============================================================ */
function sortedSongs() {
  const sort = $('sortSelect').value;
  const q = ($(effectiveLayout === 'mobile' ? 'searchInputMobile' : 'searchInput').value || '').trim().toLowerCase();
  const filtered = songs.filter((s) => !q || [s.title, s.artist, s.album, s.genre].some((v) => String(v || '').toLowerCase().includes(q)));
  filtered.sort((a, b) => {
    if (sort === 'title') return (a.title || '').localeCompare(b.title || '', 'ru');
    if (sort === 'artist') return (a.artist || '').localeCompare(b.artist || '', 'ru');
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return filtered;
}

function renderLibrary() {
  const list = sortedSongs();
  const total = songs.length;
  $('libraryCount').textContent = `${total} ${plural(total, 'песня', 'песни', 'песен')}`;
  const container = $('songList');
  if (!list.length) {
    container.innerHTML = `<div class="empty-list">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>
      <div>${total ? 'Ничего не найдено' : 'Библиотека пуста'}</div>
    </div>`;
    return;
  }
  container.innerHTML = list.map((s) => `
    <button type="button" class="song-item ${s.id === currentId ? 'active' : ''}" data-id="${esc(s.id)}" role="option" aria-selected="${s.id === currentId}">
      <img src="${esc(s.cover || EMPTY_COVER)}" alt="" loading="lazy" />
      <div class="song-item-text">
        <strong>${esc(s.title || 'Без названия')}</strong>
        <span>${esc(s.artist || 'Неизвестный автор')}</span>
      </div>
      ${s.audioBlob ? '<svg class="badge-audio" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>' : ''}
    </button>
  `).join('');
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

async function selectSong(id, { switchTab = true } = {}) {
  if (dirty) await saveNow();
  const song = songs.find((s) => s.id === id) || songs[0];
  if (!song) { createSong(); return; }
  currentId = song.id;
  draft = { ...song };
  dirty = false;
  setStatus('Сохранено');
  loadAudioForDraft();
  renderForm();
  renderLive();
  renderLibrary();
  if (switchTab && effectiveLayout === 'mobile') setTab('editor');
}

async function createSong() {
  if (dirty) await saveNow();
  const preset = COVER_PRESETS[Math.floor(Math.random() * COVER_PRESETS.length)];
  const song = emptySong({
    title: 'Новая песня',
    artist: '',
    cover: makeCover(preset, 'Новая песня'),
  });
  await putSong(song);
  songs.unshift(song);
  currentId = song.id;
  draft = { ...song };
  dirty = false;
  setStatus('Сохранено');
  stopAudio();
  loadAudioForDraft();
  renderForm();
  renderLive();
  renderLibrary();
  if (effectiveLayout === 'mobile') setTab('editor');
  $('titleInput').focus();
  $('titleInput').select();
}

function makeCover(preset, text) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  return renderGeneratedCover(canvas, { ...preset, text });
}

/* ============================================================
   Form & live preview
   ============================================================ */
function setStatus(text, cls = '') {
  const el = $('saveStatus');
  el.textContent = text;
  el.className = `sub save-status ${cls}`;
}

function markDirty() {
  dirty = true;
  setStatus('Есть несохранённые правки', 'dirty');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveNow(), 900);
}

async function saveNow({ silent = true } = {}) {
  clearTimeout(saveTimer);
  if (!draft || !dirty) return;
  setStatus('Сохранение…', 'saving');
  draft.title = draft.title.trim();
  draft.artist = draft.artist.trim();
  draft.album = draft.album.trim();
  draft.genre = draft.genre.trim();
  draft.notes = String(draft.notes || '').trim();
  draft.year = String(draft.year || '').trim();
  draft.updatedAt = Date.now();
  const record = { ...draft };
  try {
    await putSong(record);
    const idx = songs.findIndex((s) => s.id === record.id);
    if (idx >= 0) songs[idx] = record; else songs.push(record);
    draft = { ...record };
    dirty = false;
    setStatus('Сохранено');
    renderLibrary();
    if (!silent) toast('Изменения сохранены');
  } catch (err) {
    console.error(err);
    setStatus('Ошибка сохранения', 'dirty');
    toast('Не удалось сохранить изменения');
  }
}

function renderForm() {
  if (!draft) return;
  $('titleInput').value = draft.title || '';
  $('artistInput').value = draft.artist || '';
  $('albumInput').value = draft.album || '';
  $('yearInput').value = draft.year || '';
  $('genreInput').value = draft.genre || '';
  $('notesInput').value = draft.notes || '';
  $('coverPreview').src = draft.cover || EMPTY_COVER;
  updateAudioUI();
}

function renderLive() {
  if (!draft) return;
  const cover = draft.cover || EMPTY_COVER;
  const title = draft.title || 'Без названия';
  const artist = draft.artist || 'Неизвестный автор';
  $('previewCover').src = cover;
  $('compactCover').src = cover;
  $('previewTitle').textContent = title;
  $('previewArtist').textContent = artist;
  $('compactTitle').textContent = title;
  $('compactArtist').textContent = artist;
  $('previewPlayerTitle').textContent = title;
  $('previewPlayerState').textContent = draft.audioBlob ? (draft.audioName || 'Аудиофайл прикреплён') : 'Добавьте аудиофайл';

  const chips = [draft.album, draft.year, draft.genre].filter(Boolean);
  $('previewChips').innerHTML = chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('');

  const rows = [
    ['Название', title],
    ['Автор', artist],
    ['Альбом', draft.album || '—'],
    ['Год', draft.year || '—'],
    ['Жанр', draft.genre || '—'],
    ['Аудио', draft.audioBlob ? `${draft.audioName} · ${fmtBytes(draft.audioSize)}` : 'Не прикреплено'],
    ['Длительность', draft.audioDuration ? fmtTime(draft.audioDuration) : '—'],
    ['Обновлено', fmtDate(draft.updatedAt)],
  ];
  $('metadataList').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

function readFields() {
  if (!draft) return;
  draft.title = $('titleInput').value;
  draft.artist = $('artistInput').value;
  draft.album = $('albumInput').value;
  draft.year = $('yearInput').value;
  draft.genre = $('genreInput').value;
  draft.notes = $('notesInput').value;
  markDirty();
  renderLive();
}

/* ============================================================
   Audio playback
   ============================================================ */
const audio = $('audioPlayer');

function loadAudioForDraft() {
  stopAudio();
  if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
  if (draft?.audioBlob) {
    audioUrl = URL.createObjectURL(draft.audioBlob);
    audio.src = audioUrl;
    audio.load();
  } else {
    audio.removeAttribute('src');
    audio.load();
  }
  updateAudioUI();
}

function updateAudioUI() {
  const hasAudio = Boolean(draft?.audioBlob);
  $('audioFileName').textContent = hasAudio ? draft.audioName : 'Аудио не прикреплено';
  $('audioFileMeta').textContent = hasAudio
    ? `${fmtBytes(draft.audioSize)}${draft.audioDuration ? ` · ${fmtTime(draft.audioDuration)}` : ''} · ${draft.audioType || 'аудио'}`
    : 'MP3, WAV, OGG, M4A или FLAC';
  $('removeAudioBtn').hidden = !hasAudio;
  $('playerBar').hidden = !hasAudio;
  $('exportMp3Actions').hidden = !(hasAudio && isMp3(draft));
  [$('editorPlay'), $('previewPlay'), $('compactPlay')].forEach((b) => { b.disabled = !hasAudio; });
  $('timeTotal').textContent = fmtTime(draft?.audioDuration || audio.duration || 0);
}

function isMp3(song) {
  return Boolean(song?.audioBlob && (song.audioType === 'audio/mpeg' || song.audioType === 'audio/mp3' || /\.mp3$/i.test(song.audioName || '')));
}

function stopAudio() {
  audio.pause();
  audio.currentTime = 0;
  document.body.classList.remove('is-playing');
}

async function togglePlay() {
  if (!draft?.audioBlob) {
    toast('Сначала прикрепите аудиофайл');
    return;
  }
  if (audio.src !== audioUrl) {
    loadAudioForDraft();
  }
  if (audio.paused) {
    try { await audio.play(); } catch (err) { toast('Не удалось воспроизвести файл'); }
  } else {
    audio.pause();
  }
}

audio.addEventListener('play', () => document.body.classList.add('is-playing'));
audio.addEventListener('pause', () => document.body.classList.remove('is-playing'));
audio.addEventListener('ended', () => document.body.classList.remove('is-playing'));
audio.addEventListener('loadedmetadata', () => {
  if (draft && Number.isFinite(audio.duration)) {
    if (Math.abs((draft.audioDuration || 0) - audio.duration) > 0.5) {
      draft.audioDuration = audio.duration;
      dirty = true;
      updateAudioUI();
      renderLive();
      saveNow();
    }
  }
});
audio.addEventListener('timeupdate', () => {
  const d = audio.duration || 0;
  $('timeCurrent').textContent = fmtTime(audio.currentTime);
  $('timeTotal').textContent = fmtTime(d);
  $('seekSlider').value = d ? Math.round((audio.currentTime / d) * 1000) : 0;
});

async function attachAudioFile(file) {
  if (!draft) return;
  if (file.size > 80 * 1024 * 1024) { toast('Файл слишком большой (максимум 80 МБ)'); return; }
  stopAudio();
  draft.audioBlob = file;
  draft.audioName = file.name;
  draft.audioType = file.type;
  draft.audioSize = file.size;
  draft.audioDuration = 0;
  dirty = true;
  loadAudioForDraft();
  renderLive();
  await saveNow();
  toast('Аудиофайл прикреплён');
}

function mp3Filename() {
  return `${(draft.title || 'Без названия')} - ${draft.artist || 'Неизвестный автор'}`.replace(/[\\/:*?"<>|]/g, '_') + '.mp3';
}

async function buildTaggedMp3Blob() {
  if (!isMp3(draft)) return null;
  const buffer = await draft.audioBlob.arrayBuffer();
  const jpeg = draft.cover?.startsWith('data:image/jpeg') ? dataUrlToBytes(draft.cover) : null;
  return new Blob([tagMp3(buffer, draft, jpeg)], { type: 'audio/mpeg' });
}

async function shareMp3() {
  if (!isMp3(draft)) return;
  try {
    const blob = await buildTaggedMp3Blob();
    const text = [draft.title, draft.artist].filter(Boolean).join(' — ');
    const result = await shareOrDownload(blob, mp3Filename(), { title: draft.title || 'Песня', text });
    if (result === 'shared') toast('Открылось «Поделиться» — выберите «Сохранить на устройство»');
    else if (result === 'downloaded') toast('MP3 с тегами скачан');
  } catch (err) {
    console.error(err);
    toast('Не удалось собрать MP3');
  }
}

async function downloadMp3() {
  if (!isMp3(draft)) return;
  try {
    const blob = await buildTaggedMp3Blob();
    downloadBlob(blob, mp3Filename());
    toast('MP3 с тегами скачан');
  } catch (err) {
    console.error(err);
    toast('Не удалось собрать MP3');
  }
}

async function shareSong() {
  if (!draft) return;
  const text = [draft.title || 'Без названия', draft.artist, draft.album].filter(Boolean).join(' — ');
  if (isMp3(draft)) { await shareMp3(); return; }
  const imageBlob = draft.cover?.startsWith('data:image/jpeg')
    ? new Blob([dataUrlToBytes(draft.cover)], { type: 'image/jpeg' })
    : null;
  const imageName = `${(draft.title || 'cover').replace(/[\\/:*?"<>|]/g, '_')}.jpg`;
  const result = await shareTextOrCopy({ title: draft.title || 'Песня', text, imageBlob, imageName });
  if (result === 'shared') toast('Песня отправлена через «Поделиться»');
  else if (result === 'copied') toast('Информация о песне скопирована');
  else if (result === 'downloaded') toast('Обложка скачана');
}

function updateShareLabels() {
  const mp3Share = canShareFiles('audio/mpeg');
  const jsonShare = canShareFiles('application/json');
  document.body.dataset.shareFiles = mp3Share ? 'yes' : 'no';
  $('shareMp3Label').textContent = mp3Share ? 'Поделиться MP3' : 'Скачать MP3 с тегами';
  $('exportBtnLabel').textContent = jsonShare ? 'Поделиться библиотекой (JSON)' : 'Скачать библиотеку (JSON)';
  $('shareSongBtn').title = mp3Share || canShareFiles('image/jpeg') ? 'Поделиться песней' : 'Поделиться информацией о песне';
}

/* ============================================================
   Cover studio
   ============================================================ */
function setStudioTab(tab) {
  studio.tab = tab;
  document.querySelectorAll('.modal-tab').forEach((b) => b.classList.toggle('active', b.dataset.coverTab === tab));
  $('coverTabUpload').hidden = tab !== 'upload';
  $('coverTabCreate').hidden = tab !== 'create';
  $('applyCoverBtn').disabled = tab === 'upload' && !studio.image;
  $('coverError').hidden = true;
  if (tab === 'create') {
    generator.text = $('coverTextInput').value || draft?.title || '';
    renderGenerator();
  }
}

function openCoverStudio(tab = 'upload') {
  $('coverModal').hidden = false;
  $('coverError').hidden = true;
  setStudioTab(tab);
}

function closeCoverStudio() {
  $('coverModal').hidden = true;
  if (studio.objectUrl) { URL.revokeObjectURL(studio.objectUrl); studio.objectUrl = null; }
  studio.image = null;
  $('cropImage').hidden = true;
  $('cropPlaceholder').hidden = false;
  $('cropControls').hidden = true;
  $('zoomSlider').value = '1';
}

function showCropImage(img, objectUrl = null) {
  if (studio.objectUrl) URL.revokeObjectURL(studio.objectUrl);
  studio.objectUrl = objectUrl;
  studio.image = img;
  studio.zoom = 1;
  studio.offsetX = 0;
  studio.offsetY = 0;
  $('zoomSlider').value = '1';
  const stage = $('cropStage');
  const imgEl = $('cropImage');
  imgEl.src = img.src;
  imgEl.hidden = false;
  $('cropPlaceholder').hidden = true;
  $('cropControls').hidden = false;
  updateCropTransform();
  $('applyCoverBtn').disabled = false;
}

function updateCropTransform() {
  const img = $('cropImage');
  img.style.transform = `translate(${studio.offsetX}px, ${studio.offsetY}px) scale(${studio.zoom})`;
}

function clampOffsets() {
  const stage = $('cropStage').clientWidth || 320;
  const limit = stage * 0.6 * studio.zoom;
  studio.offsetX = Math.max(-limit, Math.min(limit, studio.offsetX));
  studio.offsetY = Math.max(-limit, Math.min(limit, studio.offsetY));
}

function renderGenerator() {
  renderGeneratedCover($('generatorCanvas'), generator);
}

function renderPresets() {
  $('presetRow').innerHTML = COVER_PRESETS.map((p, i) => `
    <button type="button" class="preset" data-preset="${i}" title="${esc(p.name)}"
      style="background: linear-gradient(135deg, ${p.color1}, ${p.color2})"></button>
  `).join('');
}

async function loadCoverFromFile(file) {
  if (!file || !file.type.startsWith('image/')) { showCoverError('Выберите изображение (JPG, PNG, WebP)'); return; }
  if (file.size > 10 * 1024 * 1024) { showCoverError('Изображение больше 10 МБ'); return; }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    openCoverStudio('upload');
    showCropImage(img, url);
  } catch {
    URL.revokeObjectURL(url);
    showCoverError('Не удалось прочитать изображение');
  }
}

async function loadCoverFromUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return;
  $('coverError').hidden = true;
  $('loadUrlBtn').disabled = true;
  try {
    const img = await loadImage(url);
    openCoverStudio('upload');
    showCropImage(img, null);
  } catch {
    showCoverError('Не удалось загрузить ссылку (возможно, ресурс запрещает загрузку)');
  } finally {
    $('loadUrlBtn').disabled = false;
  }
}

function showCoverError(msg) {
  $('coverError').textContent = msg;
  $('coverError').hidden = false;
}

function applyCover() {
  if (!draft) return;
  let dataUrl;
  if (studio.tab === 'upload') {
    if (!studio.image) return;
    const size = $('cropStage').clientWidth || 320;
    dataUrl = cropImageToDataUrl(studio.image, size, studio.zoom, studio.offsetX, studio.offsetY);
  } else {
    dataUrl = $('generatorCanvas').toDataURL('image/jpeg', 0.88);
  }
  draft.cover = dataUrl;
  dirty = true;
  $('coverPreview').src = dataUrl;
  renderLive();
  closeCoverStudio();
  saveNow();
  toast('Обложка обновлена');
}

/* ============================================================
   Library JSON export / import
   ============================================================ */
async function exportLibrary() {
  const payload = {
    app: 'ТрекСтудия',
    version: 1,
    exportedAt: new Date().toISOString(),
    songs: songs.map(({ audioBlob, ...meta }) => meta),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const result = await shareOrDownload(blob, 'trekstudio-library.json', {
    title: 'Библиотека ТрекСтудия',
    text: `Песен в библиотеке: ${songs.length}`,
  });
  if (result === 'shared') toast('Открылось «Поделиться» для библиотеки');
  else if (result === 'downloaded') toast('Библиотека скачана');
}

async function importLibrary(file) {
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.songs;
    if (!Array.isArray(list)) throw new Error('Неверный формат');
    let count = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const cover = typeof raw.cover === 'string' && raw.cover.startsWith('data:image/') ? raw.cover : '';
      const song = emptySong({
        title: String(raw.title || 'Без названия').slice(0, 120),
        artist: String(raw.artist || '').slice(0, 120),
        album: String(raw.album || '').slice(0, 120),
        year: String(raw.year || '').slice(0, 8),
        genre: String(raw.genre || '').slice(0, 60),
        notes: String(raw.notes || '').slice(0, 6000),
        cover,
      });
      await putSong(song);
      songs.push(song);
      count++;
    }
    if (count) await selectSong(songs[songs.length - 1].id, { switchTab: false });
    toast(`Импортировано песен: ${count}`);
  } catch (err) {
    console.error(err);
    toast('Не удалось импортировать файл');
  }
}

/* ============================================================
   Events
   ============================================================ */
function bindEvents() {
  // Adaptive layout
  window.addEventListener('resize', applyLayout);
  $('layoutSwitch').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-layout-mode]');
    if (!btn) return;
    layoutMode = btn.dataset.layoutMode;
    localStorage.setItem('trekstudio_layout', layoutMode);
    applyLayout();
    closeDropdown();
  });

  // Theme
  const savedTheme = localStorage.getItem('trekstudio_theme');
  if (savedTheme) document.body.dataset.theme = savedTheme;
  $('themeBtn').addEventListener('click', () => {
    const next = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
    document.body.dataset.theme = next;
    localStorage.setItem('trekstudio_theme', next);
    document.querySelector('meta[name="theme-color"]').content = next === 'dark' ? '#0d1017' : '#f2f4f9';
  });

  // Dropdown
  const closeDropdown = () => { $('moreMenu').hidden = true; $('moreBtn').setAttribute('aria-expanded', 'false'); };
  $('moreBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('moreMenu');
    menu.hidden = !menu.hidden;
    $('moreBtn').setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-wrap')) closeDropdown();
  });
  $('exportBtn').addEventListener('click', () => { exportLibrary(); closeDropdown(); });
  $('importBtn').addEventListener('click', () => { $('importInput').click(); closeDropdown(); });
  $('importInput').addEventListener('change', (e) => {
    if (e.target.files[0]) importLibrary(e.target.files[0]);
    e.target.value = '';
  });

  // Search & sort
  ['searchInput', 'searchInputMobile'].forEach((id) => {
    $(id).addEventListener('input', (e) => {
      const other = id === 'searchInput' ? 'searchInputMobile' : 'searchInput';
      $(other).value = e.target.value;
      renderLibrary();
    });
  });
  $('sortSelect').addEventListener('change', renderLibrary);

  // Library
  $('songList').addEventListener('click', (e) => {
    const item = e.target.closest('.song-item');
    if (item) selectSong(item.dataset.id);
  });
  $('addSongBtn').addEventListener('click', createSong);
  $('addSongBtnSide').addEventListener('click', createSong);
  $('menuBtn').addEventListener('click', () => setTab('library'));
  document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  // Form fields
  ['titleInput', 'artistInput', 'albumInput', 'yearInput', 'genreInput', 'notesInput'].forEach((id) => {
    $(id).addEventListener('input', readFields);
  });
  $('songForm').addEventListener('submit', (e) => { e.preventDefault(); saveNow({ silent: false }); });
  $('resetBtn').addEventListener('click', () => {
    const original = songs.find((s) => s.id === currentId);
    if (!original) return;
    draft = { ...original };
    dirty = false;
    clearTimeout(saveTimer);
    setStatus('Правки сброшены');
    renderForm();
    renderLive();
  });

  // Duplicate / delete
  $('duplicateBtn').addEventListener('click', async () => {
    if (!draft) return;
    if (dirty) await saveNow();
    const copy = { ...draft, id: uid(), title: `${draft.title || 'Без названия'} (копия)`, createdAt: Date.now(), updatedAt: Date.now() };
    await putSong(copy);
    songs.push(copy);
    await selectSong(copy.id, { switchTab: false });
    toast('Копия песни создана');
  });
  $('deleteBtn').addEventListener('click', async () => {
    if (!draft) return;
    const ok = await askConfirm('Удалить песню?', `«${draft.title || 'Без названия'}» будет удалена из библиотеки без возможности восстановления.`);
    if (!ok) return;
    clearTimeout(saveTimer);
    dirty = false;
    await removeSong(currentId);
    songs = songs.filter((s) => s.id !== currentId);
    currentId = null;
    draft = null;
    stopAudio();
    if (songs.length) {
      await selectSong(songs[0].id, { switchTab: false });
    } else {
      audio.removeAttribute('src');
      renderForm(); renderLive(); renderLibrary();
    }
    toast('Песня удалена');
  });
  $('confirmCancel').addEventListener('click', () => closeConfirm(false));
  $('confirmOk').addEventListener('click', () => closeConfirm(true));

  // Cover studio opening
  $('changeCoverBtn').addEventListener('click', () => openCoverStudio('upload'));
  $('generateCoverBtn').addEventListener('click', () => openCoverStudio('create'));
  $('coverFrame').addEventListener('click', () => openCoverStudio('upload'));
  $('coverFrame').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCoverStudio('upload'); } });
  $('closeCoverModal').addEventListener('click', closeCoverStudio);
  $('cancelCoverModal').addEventListener('click', closeCoverStudio);
  $('coverModal').addEventListener('click', (e) => { if (e.target === $('coverModal')) closeCoverStudio(); });
  $('pickCoverBtn').addEventListener('click', () => $('coverFileInput').click());
  $('coverFileInput').addEventListener('change', (e) => {
    if (e.target.files[0]) loadCoverFromFile(e.target.files[0]);
    e.target.value = '';
  });
  $('loadUrlBtn').addEventListener('click', () => loadCoverFromUrl($('coverUrlInput').value));
  $('coverUrlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadCoverFromUrl(e.target.value); });
  document.querySelectorAll('.modal-tab').forEach((b) => b.addEventListener('click', () => setStudioTab(b.dataset.coverTab)));
  $('applyCoverBtn').addEventListener('click', applyCover);

  // Crop drag & zoom
  const stage = $('cropStage');
  stage.addEventListener('pointerdown', (e) => {
    if (!studio.image) return;
    studio.dragging = true;
    studio.startX = e.clientX - studio.offsetX;
    studio.startY = e.clientY - studio.offsetY;
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!studio.dragging) return;
    studio.offsetX = e.clientX - studio.startX;
    studio.offsetY = e.clientY - studio.startY;
    clampOffsets();
    updateCropTransform();
  });
  const endDrag = () => { studio.dragging = false; };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  $('zoomSlider').addEventListener('input', (e) => {
    studio.zoom = Number(e.target.value);
    clampOffsets();
    updateCropTransform();
  });

  // Cover generator controls
  renderPresets();
  $('presetRow').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (!btn) return;
    const p = COVER_PRESETS[Number(btn.dataset.preset)];
    generator.color1 = p.color1;
    generator.color2 = p.color2;
    generator.pattern = p.pattern;
    $('color1').value = p.color1;
    $('color2').value = p.color2;
    $('patternSelect').value = p.pattern;
    document.querySelectorAll('.preset').forEach((b) => b.classList.toggle('active', b === btn));
    renderGenerator();
  });
  $('color1').addEventListener('input', (e) => { generator.color1 = e.target.value; renderGenerator(); });
  $('color2').addEventListener('input', (e) => { generator.color2 = e.target.value; renderGenerator(); });
  $('patternSelect').addEventListener('change', (e) => { generator.pattern = e.target.value; renderGenerator(); });
  $('coverTextInput').addEventListener('input', (e) => { generator.text = e.target.value; renderGenerator(); });

  // Cover drag & drop and clipboard paste
  const wireImageDrop = (zone) => {
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
      if (file) loadCoverFromFile(file);
    });
  };
  wireImageDrop($('coverDropZone'));
  wireImageDrop($('cropStage'));
  document.addEventListener('paste', (e) => {
    if ($('coverModal').hidden) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) loadCoverFromFile(item.getAsFile());
  });

  // Audio
  $('attachAudioBtn').addEventListener('click', () => $('audioFileInput').click());
  $('audioFileInput').addEventListener('change', (e) => {
    if (e.target.files[0]) attachAudioFile(e.target.files[0]);
    e.target.value = '';
  });
  $('removeAudioBtn').addEventListener('click', async () => {
    if (!draft) return;
    stopAudio();
    Object.assign(draft, { audioBlob: null, audioName: '', audioType: '', audioSize: 0, audioDuration: 0 });
    dirty = true;
    loadAudioForDraft();
    renderLive();
    await saveNow();
    toast('Аудиофайл откреплён');
  });
  const audioDrop = $('audioDropZone');
  audioDrop.addEventListener('dragover', (e) => { e.preventDefault(); audioDrop.classList.add('drag-over'); });
  audioDrop.addEventListener('dragleave', () => audioDrop.classList.remove('drag-over'));
  audioDrop.addEventListener('drop', (e) => {
    e.preventDefault();
    audioDrop.classList.remove('drag-over');
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac)$/i.test(f.name));
    if (file) attachAudioFile(file);
  });
  ['editorPlay', 'previewPlay', 'compactPlay'].forEach((id) => $(id).addEventListener('click', togglePlay));
  $('seekSlider').addEventListener('input', (e) => {
    if (audio.duration) audio.currentTime = (Number(e.target.value) / 1000) * audio.duration;
  });
  $('shareMp3Btn').addEventListener('click', shareMp3);
  $('downloadMp3Btn').addEventListener('click', downloadMp3);
  $('shareSongBtn').addEventListener('click', shareSong);

  // Keyboard
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('coverModal').hidden) closeCoverStudio();
      else if (!$('confirmModal').hidden) closeConfirm(false);
      else closeDropdown();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveNow({ silent: false });
    }
  });
}

/* ============================================================
   Boot
   ============================================================ */
async function init() {
  bindEvents();
  updateShareLabels();
  applyLayout();
  try {
    await seedIfNeeded();
    songs = await getAllSongs();
    songs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (err) {
    console.error('Storage unavailable', err);
    toast('Не удалось открыть локальное хранилище');
    songs = [];
  }
  if (songs.length) await selectSong(songs[0].id, { switchTab: false });
  else renderLibrary();
}

init();
