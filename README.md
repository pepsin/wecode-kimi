# WeCode Kimi Bot

A WeChat bot that integrates with **Kimi CLI** via the official Agent SDK, allowing you to interact with Kimi AI through WeChat messages.

## Prerequisites

1. **Kimi CLI** installed and authenticated:
   ```bash
   curl -LsSf https://code.kimi.com/install.sh | bash
   ```

2. **Node.js** >= 20

> ⚠️ **Note on Model Configuration**: This bot uses the default model configured in your Kimi CLI. The model `kimi-code/kimi-for-coding` is a special subscription offered by Moonshot (月之暗面) for Kimi Code users. Make sure your `~/.kimi/config.toml` has a valid model configured:
> ```toml
> default_model = "kimi-code/kimi-for-coding"  # or your available model
> ```
> Run `kimi models` to see available models in your account.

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
# Optional: Kimi Agent SDK Configuration
KIMI_THINKING=true
KIMI_YOLO_MODE=true

# Optional: Request timeout (ms) - default 5 minutes
KIMI_REQUEST_TIMEOUT_MS=300000

# Optional: Bot Settings
LOG_LEVEL=info
BOT_LOCALE=zh

# Optional: WeChat QR Code timeout (ms)
WECHAT_QR_TIMEOUT_MS=480000
```

## Usage

### Start the Bot

```bash
npm run dev   # Development mode
# or
npm start     # Production mode
```

### Authenticate with WeChat

On first run, a QR code will be displayed in the terminal. Scan it with WeChat to authenticate.

## Available Commands

- `/start` - Start using the bot
- `/help` - Show help message
- `/status` - Check Kimi CLI status
- `/projects` - List available projects
- `/open <path>` - Open/switch to a project directory
- `/new` - Start a new conversation
- `/clear` - Clear conversation history

## Testing

Run the mock test suite to verify the bot functionality without needing WeChat:

```bash
npm test
```

This will run a series of tests:
1. Check Kimi CLI health
2. Test `/status` command
3. Test `/help` command
4. Test `/projects` command
5. Test `/new` command
6. Test `/open` command

## How It Works

The bot uses the **Kimi Agent SDK** (`@moonshot-ai/kimi-agent-sdk`) to communicate directly with Kimi CLI:

```
WeChat Message → WeCode Bot → Kimi Agent SDK → Kimi AI
                     ↑                           ↓
              WeChat Response ← Streamed Response
```

### Key Features

- **Direct SDK Integration**: No need to run `kimi web` separately
- **Session Management**: Maintains separate sessions per user
- **Project Switching**: Support for multiple work directories
- **Streaming Responses**: Real-time response streaming with typing indicators
- **Auto-approve Tools**: YOLO mode for seamless operation

## Development

```bash
# Run in development mode
npm run dev

# Build
npm run build

# Run tests
npm test

# Lint
npm run lint

# Format
npm run format
```

## Architecture

### Main Components

- **`src/kimi/client.ts`** - Kimi Agent SDK wrapper
- **`src/handlers/`** - Message handlers (text, voice, media)
- **`src/commands/`** - Bot commands implementation
- **`src/wechat/`** - WeChat client and protocol handling
- **`src/test/`** - Mock test suite

### Configuration Options

| Variable | Default | Description |
|----------|---------|-------------|
| `KIMI_THINKING` | `true` | Enable thinking mode |
| `KIMI_YOLO_MODE` | `true` | Auto-approve tool calls |
| `KIMI_REQUEST_TIMEOUT_MS` | `300000` | Request timeout (5 min) |
| `LOG_LEVEL` | `info` | Log verbosity |
| `BOT_LOCALE` | `zh` | Bot language |

## Troubleshooting

### Error: "LLM is not set" or "Default model not found"

This error means your Kimi CLI configuration has an invalid model. To fix:

1. Check your current config:
   ```bash
   cat ~/.kimi/config.toml
   ```

2. Find available models:
   ```bash
   kimi models
   ```

3. Update the default model in `~/.kimi/config.toml`:
   ```toml
   default_model = "kimi-code/kimi-for-coding"  # Use your available model
   ```

> **Note**: `kimi-code/kimi-for-coding` is a special subscription offered by Moonshot (月之暗面) for Kimi Code CLI users.

## License

MIT
