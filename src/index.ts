import { validateConfig } from './config/index.js';
import { logger } from './utils/logger.js';
import { loadOrCreateAccount, deleteAccount } from './wechat/auth.js';
import { createWeChatClient } from './wechat/client.js';
import { createGateway } from './wechat/gateway.js';
import { handleTextMessage, handleVoiceMessage, handleMediaMessage } from './handlers/text.js';
import { registerAllCommands } from './commands/index.js';
import type { InternalMessage } from './wechat/types.js';

const EXIT_AUTH_ERROR = 2;
const EXIT_RUNTIME_ERROR = 3;

async function main(): Promise<void> {
  console.log('\n🚀 启动 WeCode Kimi Bot...\n');

  try {
    // Validate configuration
    validateConfig();
    logger.info('Configuration loaded successfully');

    // Register commands
    registerAllCommands();
    logger.info('Commands registered');

    // Load or create account
    const account = await loadOrCreateAccount();
    if (!account) {
      console.error('❌ 无法加载或创建账户，程序退出');
      process.exit(EXIT_AUTH_ERROR);
    }

    logger.info(`Account loaded: ${account.accountId}`);
    logger.debug(`Base URL: ${account.baseUrl}`);
    logger.debug(`CDN URL: ${account.cdnBaseUrl}`);

    // Create client
    const client = createWeChatClient(account);
    logger.info('WeChat client created');

    // Create gateway
    const gateway = createGateway(account, client);

    // Set up message handlers
    gateway.on('message', async (message: InternalMessage) => {
      try {
        // Handle different message types
        if (message.mediaType === 'voice') {
          await handleVoiceMessage(message, client);
        } else if (message.mediaType) {
          await handleMediaMessage(message, client);
        } else {
          await handleTextMessage(message, client);
        }
      } catch (err) {
        logger.error('Error handling message:', err);
        try {
          await client.sendText(message.from, '❌ 处理消息时出错，请重试。', message.contextToken);
        } catch (sendErr) {
          logger.error('Failed to send error message:', sendErr);
        }
      }
    });

    gateway.on('error', (error: Error) => {
      logger.error('Gateway error:', error);
    });

    gateway.on('connected', () => {
      console.log('\n✅ Bot 已连接到 WeChat!\n');
      console.log('发送 /help 查看可用命令\n');
    });

    gateway.on('disconnected', () => {
      console.log('\n⚠️ Bot 已断开连接\n');
    });

    gateway.on('sessionExpired', async (error: Error) => {
      console.error('\n❌ 会话已过期:', error.message);
      console.log('\n🔄 正在清除登录信息并重新登录...\n');

      // Delete the expired account
      deleteAccount(account.accountId);

      // Stop the gateway
      gateway.stop();

      // Prompt user to restart the bot
      console.log('请重新运行程序以完成登录。');
      process.exit(EXIT_AUTH_ERROR);
    });

    // Handle graceful shutdown
    const shutdown = () => {
      console.log('\n🛑 正在关闭...\n');
      gateway.stop();
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    // Start gateway
    await gateway.start();
  } catch (err) {
    logger.error('Fatal error:', err);
    console.error('\n❌ 程序错误:', err instanceof Error ? err.message : String(err));
    process.exit(EXIT_RUNTIME_ERROR);
  }
}

// Run main
void main();
