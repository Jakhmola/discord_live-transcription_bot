import 'dotenv/config';
import { Client, GatewayIntentBits, Events, REST, Routes, SlashCommandBuilder, ActivityType } from 'discord.js';
import { joinVoiceChannel, getVoiceConnection, EndBehaviorType, VoiceConnectionStatus } from '@discordjs/voice';
import { transcribeStream } from './transcribe.js';
import { createRealtimeSession, streamToGladia } from './transcribe-realtime.js';
import { SpeakerManager } from './SpeakerManager.js';

const SPEAKING_TIMEOUT_MS = 15_000; // drop a user's session if audio hangs >15s

// guildId -> { manager, mode, voiceChannelName, textChannel }
const guildSessions = new Map();

// --- Slash command definitions ---
const commands = [
  new SlashCommandBuilder()
    .setName('join')
    .setDescription('Join your voice channel and start transcribing')
    .addStringOption((opt) =>
      opt.setName('mode')
        .setDescription('Transcription mode')
        .addChoices(
          { name: 'buffered (default)', value: 'buffered' },
          { name: 'realtime', value: 'realtime' },
        )
    ),
  new SlashCommandBuilder()
    .setName('leave')
    .setDescription('Leave the voice channel'),
].map((c) => c.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// --- Presence helpers ---
function updatePresence() {
  const count = guildSessions.size;
  if (count === 0) {
    client.user.setPresence({ activities: [], status: 'online' });
  } else {
    const names = [...guildSessions.values()].map((s) => `#${s.voiceChannelName}`).join(', ');
    client.user.setActivity(`🎙️ ${names}`, { type: ActivityType.Listening });
  }
}

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag}`);
  updatePresence();
  const rest = new REST().setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(Routes.applicationCommands(process.env.DISCORD_CLIENT_ID), { body: commands });
    console.log('Slash commands registered globally.');
  } catch (err) {
    console.error('Failed to register slash commands:', err.message);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'join') {
    const mode = interaction.options.getString('mode') ?? 'buffered';
    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) {
      return interaction.reply({ content: 'You need to be in a voice channel first!', ephemeral: true });
    }

    await interaction.deferReply();

    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: interaction.guild.id,
      adapterCreator: interaction.guild.voiceAdapterCreator,
      selfDeaf: false,
    });

    connection.once(VoiceConnectionStatus.Ready, () => {
      console.log(`Voice connection ready (mode: ${mode})`);

      const manager = new SpeakerManager(interaction.channel, {
        guildId: interaction.guild.id,
        channelId: interaction.channel.id,
        mode,
      });

      guildSessions.set(interaction.guild.id, {
        manager,
        mode,
        voiceChannelName: voiceChannel.name,
        textChannel: interaction.channel,
      });
      updatePresence();

      interaction.editReply(`Joined **${voiceChannel.name}** — transcription mode: **${mode}**.`);

      if (mode === 'realtime') {
        listenForSpeechRealtime(connection, manager);
      } else {
        listenForSpeechBuffered(connection, manager);
      }
    });

    // Error resilience: reconnect up to 3 times on non-fatal errors
    let reconnectAttempts = 0;
    connection.on('error', (err) => {
      console.error(`Voice connection error (attempt ${reconnectAttempts}):`, err.message);
      if (reconnectAttempts < 3) {
        reconnectAttempts++;
        setTimeout(() => {
          try { connection.rejoin(); } catch { /* already destroyed */ }
        }, 2000 * reconnectAttempts);
      } else {
        interaction.channel.send('⚠️ Voice connection failed repeatedly. Use `/join` to reconnect.').catch(() => {});
        teardown(interaction.guild.id);
      }
    });

    connection.on(VoiceConnectionStatus.Disconnected, () => {
      console.warn(`[${interaction.guild.id}] Voice disconnected — attempting reconnect...`);
      try { connection.rejoin(); } catch { teardown(interaction.guild.id); }
    });
  }

  if (interaction.commandName === 'leave') {
    const connection = getVoiceConnection(interaction.guild.id);
    if (connection) {
      teardown(interaction.guild.id);
      connection.destroy();
      return interaction.reply('Left the voice channel.');
    }
    return interaction.reply({ content: 'I am not in a voice channel.', ephemeral: true });
  }
});

function teardown(guildId) {
  const session = guildSessions.get(guildId);
  if (session) {
    session.manager.destroy();
    guildSessions.delete(guildId);
    updatePresence();
  }
}

function listenForSpeechBuffered(connection, manager) {
  const receiver = connection.receiver;

  receiver.speaking.on('start', (userId) => {
    if (!manager.tryAcquire(userId)) return;
    console.log(`[buffered] User ${userId} started speaking`);

    const audioStream = receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 },
    });

    // Timeout guard: if stream hangs, release the user slot
    const timeout = setTimeout(() => {
      console.warn(`[buffered] Timeout for user ${userId}, destroying stream`);
      audioStream.destroy();
      manager.release(userId);
    }, SPEAKING_TIMEOUT_MS);

    audioStream.on('end', () => { clearTimeout(timeout); manager.release(userId); });
    audioStream.on('error', () => { clearTimeout(timeout); manager.release(userId); });

    transcribeStream(audioStream, userId)
      .then((transcript) => manager.postFinal(userId, transcript))
      .catch((err) => {
        console.error('[buffered] Transcription error:', err.message);
        manager.release(userId);
      });
  });
}

function listenForSpeechRealtime(connection, manager) {
  const receiver = connection.receiver;

  receiver.speaking.on('start', async (userId) => {
    if (!manager.tryAcquire(userId)) return;
    console.log(`[realtime] User ${userId} started speaking`);

    let session;
    // Retry Gladia session creation up to 2 times on transient errors
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        session = await createRealtimeSession((text, isFinal) => {
          if (isFinal) {
            manager.postFinal(userId, text);
          } else {
            manager.postPartial(userId, text);
          }
        });
        break;
      } catch (err) {
        console.error(`[realtime] Gladia session attempt ${attempt} failed:`, err.message);
        if (attempt === 2) {
          manager.release(userId);
          return;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    }

    const audioStream = receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 },
    });

    const timeout = setTimeout(() => {
      console.warn(`[realtime] Timeout for user ${userId}, closing session`);
      audioStream.destroy();
      session.stop();
      manager.release(userId);
    }, SPEAKING_TIMEOUT_MS);

    audioStream.on('end', () => { clearTimeout(timeout); manager.release(userId); });
    audioStream.on('error', () => { clearTimeout(timeout); session.stop(); manager.release(userId); });

    streamToGladia(audioStream, session);
  });
}

client.login(process.env.DISCORD_TOKEN);
