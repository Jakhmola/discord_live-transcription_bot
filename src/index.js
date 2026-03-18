import 'dotenv/config';
import { Client, GatewayIntentBits, Events } from 'discord.js';
import { joinVoiceChannel, getVoiceConnection, EndBehaviorType, VoiceConnectionStatus } from '@discordjs/voice';
import { transcribeStream } from './transcribe.js';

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

  if (message.content === '!join') {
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
      console.log('Voice connection ready');
      message.reply(`Joined **${voiceChannel.name}** and listening for speech.`);
      listenForSpeech(connection, message.channel);
    });

    connection.on('error', (err) => {
      console.error('Voice connection error:', err);
      message.reply('Voice connection error.');
    });
  }

  if (message.content === '!leave') {
    const connection = getVoiceConnection(message.guild.id);
    if (connection) {
      connection.destroy();
      message.reply('Left the voice channel.');
    } else {
      message.reply('I am not in a voice channel.');
    }
  }
});

function listenForSpeech(connection, textChannel) {
  const receiver = connection.receiver;

  receiver.speaking.on('start', (userId) => {
    console.log(`User ${userId} started speaking`);
    const audioStream = receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: 1000,
      },
    });

    transcribeStream(audioStream, userId).then((transcript) => {
      if (transcript) {
        textChannel.send(`<@${userId}>: ${transcript}`);
      }
    }).catch((err) => {
      console.error('Transcription error:', err.message);
    });
  });
}

client.login(process.env.DISCORD_TOKEN);
