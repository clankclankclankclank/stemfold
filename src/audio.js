export const localHost = ['localhost', '127.0.0.1'].includes(location.hostname);

export async function localEngineAvailable(signal) {
  if (!localHost) return false;
  try {
    const response = await fetch('/health', { signal });
    return response.ok && (await response.json()).engine === 'mlx';
  } catch (error) {
    if (signal?.aborted) throw error;
    return false;
  }
}

async function checkDuration(url) {
  const player = new Audio();
  try {
    const duration = await new Promise((resolve, reject) => {
      player.onloadedmetadata = () => resolve(player.duration);
      player.onerror = () => reject(new Error('Your browser could not read this audio file.'));
      player.preload = 'metadata';
      player.src = url;
    });
    if (!Number.isFinite(duration) || duration > 300 || duration < 0.1) {
      throw new Error('Choose audio between 0.1 seconds and 5 minutes for browser processing.');
    }
  } finally {
    player.removeAttribute('src');
    player.load();
  }
}

// Warm the same Cache Storage entry used by web-audio-separation 0.3.1.
// Without Cache Storage, leave the download to the library to avoid fetching twice.
export async function prepareModel(url, onProgress) {
  if (!globalThis.caches) return;
  let cache;
  try {
    cache = await caches.open('web-demix2-models');
    if (await cache.match(url)) return;
  } catch { return; }
  const response = await fetch(url);
  if (!response.ok) throw new Error('Model download failed. Check your connection and retry.');
  const total = Number(response.headers.get('content-length'));
  let bytes = 0;
  const stream = response.body?.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      onProgress({
        label: 'Downloading model · ' + (bytes / 1048576).toFixed(1) + ' MB',
        fraction: total > 0 ? Math.min(bytes / total, 1) : undefined,
      });
      controller.enqueue(chunk);
    },
  }));
  try {
    await cache.put(url, stream ? new Response(stream, { headers: response.headers }) : response);
  } catch {
    onProgress({ label: 'Cache unavailable. Loading directly…' });
  }
}

export async function splitAudio(file, mode, onProgress) {
  if (mode !== 'browser') {
    const body = new FormData();
    body.append('audio', file);
    body.append('quality', mode);
    onProgress({ label: 'Running RoFormer on your Mac…' });
    const response = await fetch('/split', {
      method: 'POST', headers: { 'X-Requested-With': 'AudioSplitter' }, body,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The local engine could not split this file.');
    return result.tracks;
  }

  const input = URL.createObjectURL(file);
  try {
    onProgress({ label: 'Reading audio…' });
    await checkDuration(input);
    onProgress({ label: 'Loading separation model…' });
    const { createSeparator, MODEL_REGISTRY } = await import('web-audio-separation');
    await prepareModel(MODEL_REGISTRY['UVR-MDX-NET-Voc_FT'].downloadUrl, onProgress);
    const separator = createSeparator('UVR-MDX-NET-Voc_FT', {
      common: {
        logLevel: 'warn',
        onProgress({ stage, fraction }) {
          const labels = {
            'loading-model': 'Starting the audio engine…',
            demixing: 'Separating vocals and instruments…',
            'writing-output': 'Preparing WAV tracks…',
          };
          onProgress({ label: labels[stage], fraction: stage === 'loading-model' && !fraction ? undefined : fraction });
        },
      },
    });
    await separator.loadModel();
    const [instrumental, vocals] = await separator.separate(input);
    if (!vocals || !instrumental) {
      for (const url of [instrumental, vocals]) if (url) URL.revokeObjectURL(url);
      throw new Error('The browser engine could not produce both tracks.');
    }
    return { vocals, instrumental };
  } finally {
    URL.revokeObjectURL(input);
  }
}

export function releaseTracks(tracks) {
  for (const url of Object.values(tracks ?? {})) {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }
}

function trimPcmWav(wav, start, end) {
  const view = new DataView(wav);
  const text = offset => String.fromCharCode(...new Uint8Array(wav, offset, 4));
  if (wav.byteLength < 44 || text(0) !== 'RIFF' || text(8) !== 'WAVE') {
    throw new Error('This output could not be read as WAV.');
  }

  let format;
  let dataOffset;
  let dataLength;
  for (let offset = 12; offset + 8 <= wav.byteLength;) {
    const size = view.getUint32(offset + 4, true);
    if (offset + 8 + size > wav.byteLength) break;
    if (text(offset) === 'fmt ' && size >= 16) {
      format = { offset, size, rate: view.getUint32(offset + 12, true), frameSize: view.getUint16(offset + 20, true) };
    }
    if (text(offset) === 'data') {
      dataOffset = offset + 8;
      dataLength = size;
    }
    offset += 8 + size + (size % 2);
  }
  if (!format?.frameSize || !format.rate || !dataOffset) throw new Error('This WAV is missing audio data.');

  const totalFrames = Math.floor(dataLength / format.frameSize);
  const first = Math.round(start * format.rate);
  const last = Math.min(totalFrames, Math.round(end * format.rate));
  if (first < 0 || last <= first) throw new Error('Choose a longer trim range.');
  const length = (last - first) * format.frameSize;
  const fmtEnd = format.offset + 8 + format.size + (format.size % 2);
  const header = new Uint8Array(12 + fmtEnd - format.offset + 8);
  header.set(new Uint8Array(wav, 0, 12));
  header.set(new Uint8Array(wav, format.offset, fmtEnd - format.offset), 12);
  header.set([100, 97, 116, 97], header.length - 8);
  const output = new DataView(header.buffer);
  output.setUint32(4, header.length + length + (length % 2) - 8, true);
  output.setUint32(header.length - 4, length, true);
  const data = new Uint8Array(wav, dataOffset + first * format.frameSize, length);
  return new Blob([header, data, new Uint8Array(length % 2)], { type: 'audio/wav' });
}

export async function selectionUrl(track, start, end, signal) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new Error("Choose a valid trim range.");
  if (!track.startsWith('blob:')) return `${track}?${new URLSearchParams({ start, end })}`;
  const response = await fetch(track, { signal });
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  return URL.createObjectURL(trimPcmWav(bytes, start, end));
}
