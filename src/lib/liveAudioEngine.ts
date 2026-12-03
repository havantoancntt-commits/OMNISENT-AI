import {
  base64ToInt16Pcm,
  computeAudioRmsLevel,
  downsampleFloat32,
  float32ToInt16Pcm,
  int16PcmToBase64,
  int16PcmToFloat32,
} from '../engine/pcmAudio';

const MIC_WORKLET_CODE = `
class PcmMicCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(new Float32Array(input[0]));
    }
    return true;
  }
}
registerProcessor('pcm-mic-capture-processor', PcmMicCaptureProcessor);
`;

export interface MicCaptureController {
  stop: () => Promise<void>;
  setMuted: (muted: boolean) => void;
  isMuted: () => boolean;
}

export async function startMicPcm16kCapture(params: {
  onPcmChunk: (base64Pcm: string, rmsLevel: number) => void;
  onError?: (err: Error) => void;
}): Promise<MicCaptureController> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Browser microphone capture is not supported in this context.');
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      sampleRate: 16_000,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx({ sampleRate: 16_000 });
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const source = ctx.createMediaStreamSource(stream);
  const silentSink = ctx.createGain();
  silentSink.gain.value = 0;
  silentSink.connect(ctx.destination);
  let muted = false;
  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let workletBlobUrl: string | null = null;

  const emitChunk = (samples: Float32Array) => {
    if (muted || samples.length === 0) {
      if (muted) params.onPcmChunk('', 0);
      return;
    }
    const downsampled = downsampleFloat32(samples, ctx.sampleRate, 16_000);
    const rms = computeAudioRmsLevel(downsampled);
    const pcm16 = float32ToInt16Pcm(downsampled);
    const b64 = int16PcmToBase64(pcm16);
    params.onPcmChunk(b64, rms);
  };

  try {
    if (ctx.audioWorklet && typeof URL !== 'undefined') {
      const blob = new Blob([MIC_WORKLET_CODE], { type: 'application/javascript' });
      workletBlobUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(workletBlobUrl);
      workletNode = new AudioWorkletNode(ctx, 'pcm-mic-capture-processor');
      workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
        if (e.data instanceof Float32Array) {
          emitChunk(e.data);
        }
      };
      source.connect(workletNode);
      workletNode.connect(silentSink);
    } else {
      throw new Error('AudioWorklet unavailable');
    }
  } catch (err) {
    if (!workletNode) {
      // Safe fallback to ScriptProcessorNode when AudioWorklet fails
      try {
        scriptNode = ctx.createScriptProcessor(2048, 1, 1);
        scriptNode.onaudioprocess = (e: AudioProcessingEvent) => {
          const ch = e.inputBuffer.getChannelData(0);
          emitChunk(new Float32Array(ch));
        };
        source.connect(scriptNode);
        scriptNode.connect(silentSink);
      } catch (fallbackErr) {
        const finalErr = fallbackErr instanceof Error ? fallbackErr : new Error(String(err));
        params.onError?.(finalErr);
        throw finalErr;
      }
    }
  }

  return {
    setMuted(nextMuted: boolean) {
      muted = nextMuted;
    },
    isMuted() {
      return muted;
    },
    async stop() {
      try {
        workletNode?.disconnect();
        scriptNode?.disconnect();
        source.disconnect();
      } catch {
        // ignore graph disconnect errors
      }
      if (workletBlobUrl) {
        URL.revokeObjectURL(workletBlobUrl);
        workletBlobUrl = null;
      }
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track stop failure
        }
      }
      try {
        await ctx.close();
      } catch {
        // ignore close failure
      }
    },
  };
}

export class Pcm24kPlayer {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ sampleRate: 24_000 });
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  enqueuePcm16Base64(base64Pcm: string, mimeType?: string): void {
    if (!base64Pcm) return;
    const pcm16 = base64ToInt16Pcm(base64Pcm);
    if (pcm16.length === 0) return;

    const rateMatch = mimeType?.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, Number(rateMatch[1]))) : 24_000;
    const floatSamples = int16PcmToFloat32(pcm16);

    const ctx = this.ensureContext();
    const buffer = ctx.createBuffer(1, floatSamples.length, sampleRate);
    buffer.getChannelData(0).set(floatSamples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
    source.start(startAt);
  }

  stopPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // ignore already stopped source
      }
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
  }

  async dispose(): Promise<void> {
    this.stopPlayback();
    if (this.ctx && this.ctx.state !== 'closed') {
      try {
        await this.ctx.close();
      } catch {
        // ignore
      }
    }
    this.ctx = null;
  }
}

export function createWavBlobUrl(base64Audio: string, mimeType = 'audio/wav'): string {
  const binary = atob(base64Audio);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}
