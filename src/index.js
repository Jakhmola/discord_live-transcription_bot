import 'dotenv/config';
import { Client, GatewayIntentBits, Events } from 'discord.js';
import { joinVoiceChannel, getVoiceConnection, EndBehaviorType, VoiceConnectionStatus } from '@discordjs/voice';
import { transcribeStream } from './transcribe.js';
import { createRealtimeSession, streamToGladia } from './transcribe-realtime.js';

// Tracks transcription mode per guild: 'buffered' | 'realtime'
const guildModes = new Map();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once(Events.ClientReady, (c) => {
  console.log(`Logged in as ${c.user.tag}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;

  if (message.content.startsWith('!join')) {
    const mode = message.content.includes('realtime') ? 'realtime' : 'buffered';
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
      return message.reply('You need to be in a voice channel first!');
    }

    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: message.guild.id,
      adapterCreator: message.guild.voiceAdapterCreator,
      selfDeaf: false,
    });

    connection.on(VoiceConnectionStatus.Ready, () => {
      console.log(`Voice connection ready (mode: ${mode})`);
      guildModes.set(message.guild.id, mode);
      message.reply(`Joined **${voiceChannel.name}** — transcription mode: **${mode}**.`);
      if (mode === 'realtime') {
        listenForSpeechRealtime(connection, message.channel);
      } else {
        listenForSpeechBuffered(connection, message.channel);
      }
    });

    connection.on('error', (err) => {
      console.error('Voice connection error:', err);
      message.reply('Voice connection error.');
    });
  }

  if (message.content === '!leave') {
    const connection = getVoiceConnection(message.guild.id);
    if (connection) {
      guildModes.delete(message.guild.id);
      connection.destroy();
      message.reply('Left the voice channel.');
    } else {
      message.reply('I am not in a voice channel.');
    }
  }
});

function listenForSpeechBuffered(connection, textChannel) {
  const receiver = connection.receiver;

  receiver.speaking.on('start', (userId) => {
    console.log(`[buffered] User ${userId} started speaking`);
    const audioStream = receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 },
    });

    transcribeStream(audioStream, userId).then((transcript) => {
      if (transcript) textChannel.send(`<@${userId}>: ${transcript}`);
    }).catch((err) => {
      console.error('[buffered] Transcription error:', err.message);
    });
  });
}

function listenForSpeechRealtime(connection, textChannel) {
  const receiver = connection.receiver;
  const activeSessions = new Set(); // track users with an open session

  receiver.speaking.on('start', async (userId) => {
    if (activeSessions.has(userId)) return; // already transcribing this user
    activeSessions.add(userId);
    console.log(`[realtime] User ${userId} started speaking`);

    let session;
    try {
      session = await createRealtimeSession((transcript) => {
        textChannel.send(`<@${userId}>: ${transcript}`);
      });
    } catch (err) {
      console.error('[realtime] Failed to create Gladia session:', err.message);
      activeSessions.delete(userId);
      return;
    }

    const audioStream = receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 },
    });

    audioStream.on('end', () => activeSessions.delete(userId));
    audioStream.on('error', () => activeSessions.delete(userId));

    streamToGladia(audioStream, session);
  });
}

client.login(process.env.DISCORD_TOKEN);
