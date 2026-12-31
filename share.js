/* Share-first file export: uses Web Share API (Android "Поделиться" →
   "Сохранить на устройство" / send to apps), falls back to a direct download.
   Inside the Capacitor Android APK, Web Share is replaced by the native
   Filesystem + Share plugins so MP3 / JSON files can be saved or sent. */

function getCapacitor() {
  const cap = typeof window !== 'undefined' ? window.Capacitor : null;
  return cap?.isNativePlatform?.() && cap?.nativePromise ? cap : null;
}

function isNative() {
  return Boolean(getCapacitor());
}

function nativeCall(plugin, method, options) {
  const cap = getCapacitor();
  if (!cap) throw new Error('Capacitor native bridge is unavailable');
  return cap.nativePromise(plugin, method, options);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

/** Writes a Blob into the app's cache directory and returns a file:// URI. */
async function writeNativeCacheFile(blob, filename) {
  const safeName = filename.replace(/[/\\?%*:|"<>]/g, '_');
  const data = await blobToBase64(blob);
  await nativeCall('Filesystem', 'writeFile', {
    path: safeName,
    data,
    directory: 'CACHE',
  });
  const { uri } = await nativeCall('Filesystem', 'getUri', {
    path: safeName,
    directory: 'CACHE',
  });
  return uri;
}

function isShareCancelled(err) {
  const msg = String(err?.message || err || '');
  return err?.name === 'AbortError' || /cancel/i.test(msg);
}

export function downloadBlob(blob, filename) {
  if (isNative()) {
    return writeNativeCacheFile(blob, filename)
      .then((uri) => nativeCall('Share', 'share', {
        files: [uri],
        title: filename,
        dialogTitle: 'Сохранить на устройство',
      }))
      .then(() => 'downloaded')
      .catch((err) => {
        console.warn('Native save failed:', err);
        return 'cancelled';
      });
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}

export function canShareFiles(mime = 'image/jpeg') {
  if (isNative()) return true;
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
  try {
    const ext = { 'audio/mpeg': 'mp3', 'application/json': 'json', 'image/jpeg': 'jpg' }[mime] || 'bin';
    const probe = new File([new Uint8Array([0x00])], `probe.${ext}`, { type: mime });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export function canShareText() {
  if (isNative()) return true;
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/**
 * Shares a file through the OS share sheet when available; otherwise downloads it.
 * Returns 'shared' | 'downloaded' | 'cancelled'.
 */
export async function shareOrDownload(blob, filename, { title = '', text = '' } = {}) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  if (isNative()) {
    try {
      const uri = await writeNativeCacheFile(blob, filename);
      await nativeCall('Share', 'share', {
        files: [uri],
        title: title || filename,
        text: text || undefined,
        dialogTitle: 'Сохранить или отправить',
      });
      return 'shared';
    } catch (err) {
      if (isShareCancelled(err)) return 'cancelled';
      console.warn('Native share failed, falling back to save:', err);
    }
  } else {
    let shareable = false;
    try {
      shareable = Boolean(navigator.share && navigator.canShare?.({ files: [file] }));
    } catch { /* noop */ }
    if (shareable) {
      try {
        await navigator.share({ files: [file], title: title || filename, text: text || undefined });
        return 'shared';
      } catch (err) {
        if (err?.name === 'AbortError') return 'cancelled';
        console.warn('Web Share failed, falling back to download:', err);
      }
    }
  }
  return downloadBlob(blob, filename);
}

/** Shares text (and optionally an image file), falling back to clipboard / download. */
export async function shareTextOrCopy({ title = '', text = '', imageBlob = null, imageName = 'cover.jpg' } = {}) {
  const parts = [];
  if (isNative()) {
    try {
      const options = { title, text, dialogTitle: 'Поделиться песней' };
      if (imageBlob) {
        options.files = [await writeNativeCacheFile(imageBlob, imageName)];
      }
      await nativeCall('Share', 'share', options);
      return 'shared';
    } catch (err) {
      if (isShareCancelled(err)) return 'cancelled';
      console.warn('Native share failed:', err);
    }
  } else {
    if (imageBlob) {
      const file = new File([imageBlob], imageName, { type: imageBlob.type || 'image/jpeg' });
      let shareable = false;
      try { shareable = Boolean(navigator.share && navigator.canShare?.({ files: [file] })); } catch { /* noop */ }
      if (shareable) {
        try {
          await navigator.share({ files: [file], title, text });
          return 'shared';
        } catch (err) {
          if (err?.name === 'AbortError') return 'cancelled';
        }
      }
      parts.push(file);
    }
    if (canShareText()) {
      try {
        await navigator.share({ title, text });
        return 'shared';
      } catch (err) {
        if (err?.name === 'AbortError') return 'cancelled';
      }
    }
  }
  if (navigator.clipboard?.writeText && text) {
    try { await navigator.clipboard.writeText(text); return 'copied'; } catch { /* noop */ }
  }
  if (imageBlob) {
    downloadBlob(imageBlob, imageName);
    return 'downloaded';
  }
  return 'cancelled';
}
