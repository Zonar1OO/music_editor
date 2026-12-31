/* Minimal ID3v2.3 tag writer for exported MP3 files.
   Supports title, artist, album, year, genre and an attached front cover. */

const encoder = new TextEncoder();

function syncSafe(size) {
  return [
    (size >> 21) & 0x7f,
    (size >> 14) & 0x7f,
    (size >> 7) & 0x7f,
    size & 0x7f,
  ];
}

function frame(id, payload) {
  const head = new Uint8Array(10);
  for (let i = 0; i < 4; i++) head[i] = id.charCodeAt(i);
  head.set(syncSafe(payload.length), 4);
  const out = new Uint8Array(10 + payload.length);
  out.set(head);
  out.set(payload, 10);
  return out;
}

function textFrame(id, value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const payload = new Uint8Array(1 + encoder.encode(text).length);
  payload[0] = 0x03; // UTF-8
  payload.set(encoder.encode(text), 1);
  return frame(id, payload);
}

function pictureFrame(jpegBytes) {
  if (!jpegBytes || !jpegBytes.length) return null;
  const mime = encoder.encode('image/jpeg\0');
  const payload = new Uint8Array(1 + mime.length + 1 + 1 + jpegBytes.length);
  let pos = 0;
  payload[pos++] = 0x00; // Latin-1 for MIME & description
  payload.set(mime, pos); pos += mime.length;
  payload[pos++] = 0x03; // Front cover
  payload[pos++] = 0x00; // Empty description terminator
  payload.set(jpegBytes, pos);
  return frame('APIC', payload);
}

function stripExistingId3(bytes) {
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    let offset = 10 + size;
    if (bytes[5] & 0x10) offset += 10; // v2.4 footer
    return bytes.subarray(offset);
  }
  return bytes;
}

export function tagMp3(arrayBuffer, song, jpegBytes) {
  const audio = stripExistingId3(new Uint8Array(arrayBuffer));
  const frames = [
    textFrame('TIT2', song.title),
    textFrame('TPE1', song.artist),
    textFrame('TALB', song.album),
    textFrame('TYER', song.year),
    textFrame('TCON', song.genre),
    pictureFrame(jpegBytes),
  ].filter(Boolean);

  const bodyLength = frames.reduce((sum, f) => sum + f.length, 0);
  const result = new Uint8Array(10 + bodyLength + audio.length);
  result.set(encoder.encode('ID3'), 0);
  result[3] = 3; // ID3v2.3
  result[4] = 0;
  result[5] = 0;
  result.set(syncSafe(bodyLength), 6);
  let pos = 10;
  for (const f of frames) {
    result.set(f, pos);
    pos += f.length;
  }
  result.set(audio, pos);
  return result;
}

/** Extract basic duration from ID3v2 / first MPEG frame (best effort). */
export function estimateMp3Duration(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const rates = [44100, 48000, 32000];
  let offset = 0;
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    offset = 10 + size;
  }
  for (let i = offset; i < Math.min(bytes.length - 4, offset + 65536); i++) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) {
      const versionBits = (bytes[i + 1] >> 3) & 0x03;
      const layerBits = (bytes[i + 1] >> 1) & 0x03;
      const brIndex = (bytes[i + 2] >> 4) & 0x0f;
      const srIndex = (bytes[i + 2] >> 2) & 0x03;
      const padding = (bytes[i + 2] >> 1) & 0x01;
      const bitrate = bitrates[brIndex] * (versionBits === 3 ? 1 : 0.5);
      const sampleRate = rates[srIndex] / (versionBits === 1 ? 2 : versionBits === 0 ? 4 : 1);
      if (bitrate > 0 && sampleRate > 0 && layerBits === 1) {
        const frameLen = Math.floor((144 * bitrate * 1000) / sampleRate) + padding;
        return Math.max(0, (bytes.length - i) / ((bitrate * 1000) / 8));
      }
    }
  }
  return 0;
}
