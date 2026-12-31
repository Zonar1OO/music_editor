/* Cover artwork helpers: generator, cropping and image normalisation. */

export const COVER_PRESETS = [
  { name: 'Закат', color1: '#ff7a59', color2: '#6c5ce7', pattern: 'rings' },
  { name: 'Океан', color1: '#0ea5e9', color2: '#1e3a8a', pattern: 'waves' },
  { name: 'Неон', color1: '#ec4899', color2: '#7c3aed', pattern: 'dots' },
  { name: 'Лес', color1: '#10b981', color2: '#064e3b', pattern: 'rings' },
  { name: 'Золото', color1: '#f59e0b', color2: '#b45309', pattern: 'waves' },
  { name: 'Ночь', color1: '#334155', color2: '#0f172a', pattern: 'dots' },
  { name: 'Лаванда', color1: '#a78bfa', color2: '#f472b6', pattern: 'rings' },
  { name: 'Коралл', color1: '#fb7185', color2: '#f97316', pattern: 'waves' },
];

export function renderGeneratedCover(canvas, { color1, color2, pattern = 'none', text = '' }) {
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, color1);
  grad.addColorStop(1, color2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Soft highlight
  const glow = ctx.createRadialGradient(size * 0.25, size * 0.2, 0, size * 0.25, size * 0.2, size * 0.75);
  glow.addColorStop(0, 'rgba(255,255,255,0.26)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  if (pattern === 'rings') {
    ctx.lineWidth = 2;
    for (let r = 40; r < size * 0.85; r += 34) {
      ctx.beginPath();
      ctx.arc(size * 0.62, size * 0.42, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.beginPath();
    ctx.arc(size * 0.62, size * 0.42, 24, 0, Math.PI * 2);
    ctx.fill();
  } else if (pattern === 'waves') {
    ctx.lineWidth = 3;
    for (let i = 0; i < 12; i++) {
      const y = size * (0.15 + i * 0.075);
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const yy = y + Math.sin((x / size) * Math.PI * 3 + i * 0.55) * 22;
        x === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
  } else if (pattern === 'dots') {
    const step = 32;
    for (let y = step / 2; y < size; y += step) {
      for (let x = step / 2; x < size; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();

  // Bottom shade for legible lettering
  const shade = ctx.createLinearGradient(0, size * 0.55, 0, size);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.52)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);

  const label = (text || '').trim().slice(0, 24);
  if (label) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 12;
    const maxWidth = size - 72;
    let fontSize = 54;
    ctx.font = `800 ${fontSize}px Inter, system-ui, sans-serif`;
    while (ctx.measureText(label).width > maxWidth && fontSize > 22) {
      fontSize -= 2;
      ctx.font = `800 ${fontSize}px Inter, system-ui, sans-serif`;
    }
    const words = label.toUpperCase().split(/\s+/);
    const lines = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
    const lineHeight = fontSize * 1.08;
    let y = size - 44 - (lines.length - 1) * lineHeight;
    for (const line of lines.slice(0, 3)) {
      ctx.fillText(line, 36, y);
      y += lineHeight;
    }
    ctx.restore();
  }
  return canvas.toDataURL('image/jpeg', 0.88);
}

export function makeCoverDataUrl(options) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  return renderGeneratedCover(canvas, options);
}

/** Composite a cropped image exactly like the crop stage preview. */
export function cropImageToDataUrl(img, stageSize, zoom, offsetX, offsetY) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const scaleToStage = size / stageSize;
  const fit = Math.min(size / img.naturalWidth, size / img.naturalHeight);
  const w = img.naturalWidth * fit;
  const h = img.naturalHeight * fit;
  ctx.translate(size / 2 + offsetX * scaleToStage, size / 2 + offsetY * scaleToStage);
  ctx.scale(zoom, zoom);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  return canvas.toDataURL('image/jpeg', 0.88);
}

/** Load an image (File, Blob or URL) as an HTMLImageElement. */
export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось загрузить изображение'));
    if (typeof src === 'string' && !(src.startsWith('data:'))) img.crossOrigin = 'anonymous';
    img.src = src;
  });
}

/** Convert an image data URL to raw JPEG bytes (for ID3 APIC frames). */
export function dataUrlToBytes(dataUrl) {
  const base64 = String(dataUrl).split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
