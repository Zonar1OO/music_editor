/* Share-first file export: uses Web Share API (Android "Поделиться" →
   "Сохранить на устройство" / send to apps), falls back to a direct download. */

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function canShareFiles(mime = 'image/jpeg') {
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
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

/**
 * Shares a file through the OS share sheet when available; otherwise downloads it.
 * Returns 'shared' | 'downloaded' | 'cancelled'.
 */
export async function shareOrDownload(blob, filename, { title = '', text = '' } = {}) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  let shareable = false;
  try {
    shareable = Boolean(navigator.share && navigator.canShare?.({ files: [file] }));
  } catch {
    shareable = false;
  }
  if (shareable) {
    try {
      await navigator.share({ files: [file], title: title || filename, text: text || undefined });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      console.warn('Web Share failed, falling back to download:', err);
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

/** Shares text (and optionally an image file), falling back to clipboard / download. */
export async function shareTextOrCopy({ title = '', text = '', imageBlob = null, imageName = 'cover.jpg' } = {}) {
  const parts = [];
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
  if (navigator.clipboard?.writeText && text) {
    try { await navigator.clipboard.writeText(text); return 'copied'; } catch { /* noop */ }
  }
  if (imageBlob) {
    downloadBlob(imageBlob, imageName);
    return 'downloaded';
  }
  return 'cancelled';
}
