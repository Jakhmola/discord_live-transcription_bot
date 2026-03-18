import { pipeline } from 'stream';
import { promisify } from 'util';
import axios from 'axios';
import prism from 'prism-media';

const pipelineAsync = promisify(pipeline);
const GLADIA_API_KEY = process.env.GLADIA_API_KEY;

/**
 * Transcribes a Discord Opus audio stream using Gladia's API.
 * @param {import('stream').Readable} audioStream - Opus audio stream from Discord
 * @param {string} userId - Discord user ID (for logging)
 * @returns {Promise<string|null>} Transcript text or null
 */
export async function transcribeStream(audioStream, userId) {
  const chunks = [];

  // Decode Opus -> PCM (16-bit signed LE, 48kHz, 2ch)
  const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });

  await new Promise((resolve) => {
    audioStream.pipe(decoder);
    decoder.on('data', (chunk) => chunks.push(chunk));
    decoder.on('end', resolve);
    // Resolve (not reject) on stream/decoder errors — decryption failures on Discord
    // silence/keepalive packets are expected and should not abort the transcription.
    decoder.on('error', (err) => {
      console.debug(`[buffered] Decoder error (ignored): ${err.message}`);
      resolve();
    });
    audioStream.on('error', (err) => {
      console.debug(`[buffered] Audio stream error (ignored): ${err.message}`);
      resolve();
    });
  });

  if (chunks.length === 0) return null;

  const pcmBuffer = Buffer.concat(chunks);

  // Convert PCM to WAV for Gladia
  const wavBuffer = pcmToWav(pcmBuffer, 48000, 2, 16);

  const formData = new FormData();
  const blob = new Blob([wavBuffer], { type: 'audio/wav' });
  formData.append('audio', blob, 'audio.wav');
  formData.append('language_behaviour', 'automatic single language');

  const response = await axios.post('https://api.gladia.io/audio/text/audio-transcription/', formData, {
    headers: {
      'x-gladia-key': GLADIA_API_KEY,
      'Content-Type': 'multipart/form-data',
    },
  });

  const prediction = response.data?.prediction;
  if (!prediction || prediction.length === 0) return null;

  return prediction.map((p) => p.transcription).join(' ').trim();
}

/**
 * Wraps raw PCM data in a WAV header.
 */
function pcmToWav(pcmBuffer, sampleRate, channels, bitDepth) {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);           // Subchunk1Size
  header.writeUInt16LE(1, 20);            // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([header, pcmBuffer]);
}
