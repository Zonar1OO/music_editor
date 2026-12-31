/* IndexedDB persistence for songs (metadata, covers and audio blobs). */
import { makeCoverDataUrl, COVER_PRESETS } from './artwork.js';

const DB_NAME = 'trekstudio_db';
const STORE = 'songs';
const SEED_FLAG = 'trekstudio_seeded_v1';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const store = transaction.objectStore(STORE);
    let result;
    try { result = fn(store); } catch (err) { reject(err); return; }
    transaction.oncomplete = () => resolve(result?.result ?? result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function getAllSongs() {
  return (await tx('readonly', (store) => store.getAll())) || [];
}

export async function putSong(song) {
  return tx('readwrite', (store) => store.put(song));
}

export async function removeSong(id) {
  return tx('readwrite', (store) => store.delete(id));
}

export function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
}

export function emptySong(overrides = {}) {
  const now = Date.now();
  return {
    id: uid(),
    title: '',
    artist: '',
    album: '',
    year: '',
    genre: '',
    notes: '',
    cover: '',
    audioBlob: null,
    audioName: '',
    audioType: '',
    audioSize: 0,
    audioDuration: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const DEMO_SONGS = [
  {
    title: 'Ночной город', artist: 'Луна и Тени', album: 'Неонquiet', year: '2026', genre: 'Инди',
    notes: 'Куплет 1\nГород дышит в окнах жёлтым светом,\nМы идём по мокрому асфальту…\n\nПрипев\nНочной город, не отпускай,\nПока не прозвучит последний аккорд.',
    preset: 0, text: 'Ночной город',
  },
  {
    title: 'Тихий океан', artist: 'Море Внутри', album: 'Горизонт', year: '2025', genre: 'Эмбиент',
    notes: 'Инструментальная композиция. Записана на побережье утром.',
    preset: 1, text: 'Тихий океан',
  },
  {
    title: 'Искры', artist: 'Красный Радио', album: 'Сигнал', year: '2024', genre: 'Рок',
    notes: 'Энергичный припев, гитара с перегрузом.',
    preset: 4, text: 'Искры',
  },
  {
    title: 'После дождя', artist: 'Анна Ветрова', album: 'Сезоны', year: '2026', genre: 'Поп',
    notes: '',
    preset: 6, text: 'После дождя',
  },
];

export async function seedIfNeeded() {
  if (localStorage.getItem(SEED_FLAG)) return;
  const existing = await getAllSongs();
  if (existing.length === 0) {
    const now = Date.now();
    for (let i = 0; i < DEMO_SONGS.length; i++) {
      const demo = DEMO_SONGS[i];
      const preset = COVER_PRESETS[demo.preset];
      await putSong(emptySong({
        title: demo.title,
        artist: demo.artist,
        album: demo.album,
        year: demo.year,
        genre: demo.genre,
        notes: demo.notes,
        cover: makeCoverDataUrl({ ...preset, text: demo.text }),
        createdAt: now - (DEMO_SONGS.length - i) * 1000,
        updatedAt: now - (DEMO_SONGS.length - i) * 1000,
      }));
    }
  }
  localStorage.setItem(SEED_FLAG, '1');
}
