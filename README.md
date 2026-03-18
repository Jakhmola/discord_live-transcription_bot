# Discord STT Bot

A Discord bot that joins voice channels and transcribes speech to text using [Gladia](https://gladia.io).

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
   - `DISCORD_CLIENT_ID` – your application's client ID
   - `GLADIA_API_KEY` – your API key from [Gladia](https://app.gladia.io)

3. **Enable bot intents**
   In the Discord Developer Portal → your app → Bot, enable:
   - `Server Members Intent`
   - `Message Content Intent`

4. **Invite the bot**
   Use OAuth2 URL with scopes: `bot`, and permissions: `Send Messages`, `Connect`, `Speak`.

## Usage

| Command | Description |
|---------|-------------|
| `!join`  | Bot joins your current voice channel and starts transcribing |
| `!leave` | Bot leaves the voice channel |

Transcriptions are posted in the text channel where `!join` was typed, prefixed with the speaker's mention.

## Run

```bash
npm start
```
