export function downsampleFloat32(
  input: Float32Array,
  sourceSampleRate: number,
  targetSampleRate = 16_000,
): Float32Array {
  if (input.length === 0) return new Float32Array(0);
  if (
    !Number.isFinite(sourceSampleRate) ||
    !Number.isFinite(targetSampleRate) ||
    sourceSampleRate <= 0 ||
    targetSampleRate <= 0 ||
    sourceSampleRate === targetSampleRate
  ) {
    return input;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(outLength);

  if (ratio > 1) {
    for (let i = 0; i < outLength; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      if (end <= start) {
        result[i] = input[Math.min(start, input.length - 1)] ?? 0;
      } else {
        let sum = 0;
        for (let j = start; j < end; j += 1) {
          sum += input[j];
        }
        result[i] = sum / (end - start);
      }
    }
    return result;
  }

  // Linear interpolation when upsampling
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[Math.min(idx, input.length - 1)] ?? 0;
    const b = input[Math.min(idx + 1, input.length - 1)] ?? a;
    result[i] = a + (b - a) * frac;
  }
  return result;
}

export function float32ToInt16Pcm(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const s = Math.max(-1, Math.min(1, Number.isFinite(input[i]) ? input[i] : 0));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

export function int16PcmToFloat32(pcm: Int16Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i += 1) {
    const val = pcm[i];
    out[i] = val < 0 ? val / 0x8000 : val / 0x7fff;
  }
  return out;
}

export function int16PcmToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToInt16Pcm(base64: string): Int16Array {
  if (!base64) return new Int16Array(0);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    const alignedLen = buf.byteLength - (buf.byteLength % 2);
    const out = new Int16Array(alignedLen / 2);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = buf.readInt16LE(i * 2);
    }
    return out;
  }
  const binary = atob(base64);
  const alignedLen = binary.length - (binary.length % 2);
  const bytes = new Uint8Array(alignedLen);
  for (let i = 0; i < alignedLen; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const out = new Int16Array(alignedLen / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = view.getInt16(i * 2, true);
  }
  return out;
}

export function computeAudioRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    if (Number.isFinite(v)) sumSq += v * v;
  }
  return Number(Math.min(1, Math.sqrt(sumSq / samples.length)).toFixed(4));
}
