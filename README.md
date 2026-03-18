# Discord STT Bot

A Discord bot that joins voice channels and transcribes speech to text using [Gladia](https://gladia.io). Supports both buffered and real-time streaming transcription, with per-session transcript logs dumped as a file when the bot leaves.

## Setup

1. **Clone and install**
   ```bash
   npm install
   ```

2. **Configure environment**
   ```bash
   cp .env.example .env
   ```
   Fill in `.env`:
   - `DISCORD_TOKEN` – your bot token from the [Discord Developer Portal](https://discord.com/developers/applications)
   - `DISCORD_CLIENT_ID` – your application's client ID (General Information → Application ID)
   - `GLADIA_API_KEY` – your API key from [Gladia](https://app.gladia.io)

3. **Enable bot intents**
   In the Discord Developer Portal → your app → Bot, enable:
   - `Server Members Intent`
   - `Message Content Intent`

4. **Invite the bot**
   Use OAuth2 URL with scopes: `bot`, `applications.commands`, and permissions: `Send Messages`, `Attach Files`, `Connect`, `Speak`.

## Usage

Slash commands (registered automatically on bot start):

| Command | Description |
|---------|-------------|
| `/join` | Join your voice channel. Optional `mode` dropdown: **buffered** (default) or **realtime** |
| `/leave` | Leave the voice channel and post the session transcript as a `.txt` file |

### Transcription modes

| Mode | How it works |
|------|-------------|
| `buffered` | Waits for each utterance to finish (1s silence), then sends the full transcript |
| `realtime` | Streams audio live to Gladia — interim results appear as editable messages, replaced by finals |

### Session transcript dump

When `/leave` is called, the bot posts a `transcript-<date>-<channel>.txt` file to the text channel containing all transcribed lines from the session, with timestamps and display names.

## Run

```bash
npm start
```

## Data

Transcripts are persisted to `./data/transcripts.db` (SQLite). The `data/` folder is git-ignored.
