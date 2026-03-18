import WebSocket from 'ws';
import axios from 'axios';
import prism from 'prism-media';

const GLADIA_API_KEY = process.env.GLADIA_API_KEY;

/**
 * Initialises a Gladia live-streaming session.
 * @param {(text: string, isFinal: boolean) => void} onTranscript - Called for interim and final transcripts
 * @returns {Promise<{sendAudio: (buf: Buffer) => void, stop: () => void}>}
 */
export async function createRealtimeSession(onTranscript) {
  const { data } = await axios.post(
    'https://api.gladia.io/v2/live',
    {
      encoding: 'wav/pcm',
      sample_rate: 48000,
      bit_depth: 16,
      channels: 1,
    },
    { headers: { 'x-gladia-key': GLADIA_API_KEY, 'Content-Type': 'application/json' } }
  );

  const ws = new WebSocket(data.url);

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'transcript' && msg.data?.utterance?.text?.trim()) {
        const text = msg.data.utterance.text.trim();
        const isFinal = msg.data.is_final === true;
        onTranscript(text, isFinal);
      }
    } catch { /* ignore malformed frames */ }
  });

  ws.on('error', (err) => console.error('[realtime] WebSocket error:', err.message));

  return {
    sendAudio(pcmStereoChunk) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(stereoToMono(pcmStereoChunk));
      }
    },
    stop() {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'stop_recording' }));
        ws.close();
      }
    },
  };
}

/**
 * Pipes a Discord Opus stream into an active Gladia realtime session.
 * @param {import('stream').Readable} audioStream
 * @param {{ sendAudio: Function, stop: Function }} session
 */
export function streamToGladia(audioStream, session) {
  const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
  audioStream.pipe(decoder);
  decoder.on('data', (chunk) => session.sendAudio(chunk));
  decoder.on('end', () => session.stop());
  audioStream.on('error', () => session.stop());
}

/** Downmix stereo 16-bit PCM to mono */
function stereoToMono(buffer) {
  const frameCount = buffer.length / 4; // stereo 16-bit = 4 bytes/frame
  const mono = Buffer.alloc(frameCount * 2);
  for (let i = 0; i < frameCount; i++) {
    const left = buffer.readInt16LE(i * 4);
    const right = buffer.readInt16LE(i * 4 + 2);
    mono.writeInt16LE(Math.round((left + right) / 2), i * 2);
  }
  return mono;
}
