# WeCode Kimi Bot

A WeChat bot that integrates with **Kimi CLI** (via `kimi web`), allowing you to interact with Kimi AI through WeChat messages.

## Prerequisites

1. **Kimi CLI** installed and available:
   ```bash
   curl -LsSf https://code.kimi.com/install.sh | bash
   ```

2. **Node.js** >= 20

## Installation

```bash
npm install
```

## Configuration

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Edit `.env`:
```env
# Kimi Web URL (default: http://localhost:8080)
KIMI_WEB_URL=http://localhost:8080

# Optional settings
LOG_LEVEL=info
BOT_LOCALE=zh
```

## Usage

### 1. Start Kimi Web

First, start the Kimi web server in a separate terminal:

```bash
kimi web
```

This will start a local web server (default: http://localhost:8080).

### 2. Start the Bot

In another terminal:

```bash
npm run dev
```

Or for production:
```bash
npm run build
npm start
```

### 3. Authenticate with WeChat

On first run, a QR code will be displayed in the terminal. Scan it with WeChat to authenticate.

## Available Commands

- `/start` - Start using the bot
- `/help` - Show help message
- `/status` - Check Kimi web status
- `/projects` - List available projects
- `/new` - Start a new conversation
- `/clear` - Clear conversation history

## How It Works

1. The bot connects to your local **kimi web** instance via HTTP API
2. User messages from WeChat are forwarded to Kimi
3. Kimi's responses are streamed back to WeChat
4. Conversation history is maintained per user (in-memory)

## Architecture

```
WeChat Message → WeCode Bot → Kimi Web API → Kimi AI
                     ↑                           ↓
              WeChat Response ← Streamed Response
```

## Differences from OpenCode Version

| Feature | WeCode (OpenCode) | WeCode Kimi |
|---------|------------------|-------------|
| AI Backend | OpenCode Server | Kimi CLI Web |
| Self-hosted | Yes | Yes (local) |
| Model | Configurable | Kimi K2.5 |
| Sessions | Persistent | In-memory |
| Projects | Full API support | Basic support |

## Development

```bash
# Run in development mode
npm run dev

# Build
npm run build

# Lint
npm run lint

# Format
npm run format
```

## License

MIT
