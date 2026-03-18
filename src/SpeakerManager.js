import { logTranscript } from './db.js';

/**
 * Manages per-user transcript state within a single voice session.
 * Handles:
 *  - deduplication (same text posted twice)
 *  - partial transcript buffering (realtime interim results)
 *  - per-user active-session guard (prevent concurrent Gladia sessions)
 *  - persistent logging to SQLite
 */
export class SpeakerManager {
  /**
   * @param {import('discord.js').TextChannel} textChannel
   * @param {{ guildId: string, channelId: string, mode: string }} meta
   */
  constructor(textChannel, meta) {
    this.textChannel = textChannel;
    this.meta = meta;
    /** @type {Map<string, { active: boolean, lastTranscript: string, partialMsgId: string|null }>} */
    this.speakers = new Map();
  }

  _getOrCreate(userId) {
    if (!this.speakers.has(userId)) {
      this.speakers.set(userId, { active: false, lastTranscript: '', partialMsgId: null });
    }
    return this.speakers.get(userId);
  }

  /** Returns true if a session can be started for this user */
  tryAcquire(userId) {
    const state = this._getOrCreate(userId);
    if (state.active) return false;
    state.active = true;
    return true;
  }

  release(userId) {
    const state = this.speakers.get(userId);
    if (state) state.active = false;
  }

  /**
   * Post or edit a partial (interim) transcript.
   * Edits the previous partial message if it exists, otherwise posts a new one.
   */
  async postPartial(userId, text) {
    const state = this._getOrCreate(userId);
    if (!text) return;

    try {
      if (state.partialMsgId) {
        const msg = await this.textChannel.messages.fetch(state.partialMsgId);
        await msg.edit(`<@${userId}> *(speaking…)*: ${text}`);
      } else {
        const msg = await this.textChannel.send(`<@${userId}> *(speaking…)*: ${text}`);
        state.partialMsgId = msg.id;
      }
    } catch { /* message may have been deleted */ }
  }

  /**
   * Post a final transcript, replacing any pending partial message.
   * Deduplicates against the last posted final transcript.
   */
  async postFinal(userId, text) {
    if (!text) return;
    const state = this._getOrCreate(userId);

    // Deduplicate
    if (text === state.lastTranscript) {
      state.partialMsgId = null;
      return;
    }
    state.lastTranscript = text;

    logTranscript({
      guildId: this.meta.guildId,
      channelId: this.meta.channelId,
      userId,
      mode: this.meta.mode,
      text,
    });

    try {
      if (state.partialMsgId) {
        const msg = await this.textChannel.messages.fetch(state.partialMsgId);
        await msg.edit(`<@${userId}>: ${text}`);
        state.partialMsgId = null;
      } else {
        await this.textChannel.send(`<@${userId}>: ${text}`);
      }
    } catch {
      await this.textChannel.send(`<@${userId}>: ${text}`).catch(() => {});
    }
  }

  /** Clean up all state (called on disconnect) */
  destroy() {
    this.speakers.clear();
  }
}
