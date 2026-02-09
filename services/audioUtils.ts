
export function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export function floatTo16BitPCM(float32Array: Float32Array): Int16Array {
  const buffer = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    buffer[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return buffer;
}

/**
 * Creates a payload compatible with the Gemini Live API's realtimeInput.
 * The SDK expects { mimeType, data } where data is base64 encoded PCM.
 */
export function createPcmBlob(data: Float32Array): { mimeType: string, data: string } {
  const pcm16 = floatTo16BitPCM(data);
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary);
  
  return {
    mimeType: 'audio/pcm;rate=16000',
    data: base64
  };
}

export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number = 24000
): Promise<AudioBuffer> {
  // Convert 16-bit PCM (Little Endian) to Float32
  const inputBuffer = data.buffer;
  const view = new DataView(inputBuffer);
  const numSamples = data.length / 2;
  const float32 = new Float32Array(numSamples);
  
  for (let i = 0; i < numSamples; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 32768.0;
  }

  // Create AudioBuffer
  const audioBuffer = ctx.createBuffer(1, numSamples, sampleRate);
  audioBuffer.getChannelData(0).set(float32);
  
  return audioBuffer;
}
