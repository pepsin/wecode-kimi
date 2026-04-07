import type { InternalMessage, WeChatClient, CommandHandler } from '../wechat/types.js';
import { logger } from '../utils/logger.js';
import { handleHelp } from './help.js';
import { handleStatus } from './status.js';
import { handleProjects } from './projects.js';
import { handleNew } from './new.js';
import { handleOpen } from './open.js';
import { clearConversation } from '../handlers/prompt.js';

// Command registry
const commands = new Map<string, CommandHandler>();

/**
 * Register a command
 */
export function registerCommand(name: string, handler: CommandHandler): void {
  commands.set(name, handler);
  logger.debug(`Registered command: /${name}`);
}

/**
 * Check if text is a command
 */
export function isCommand(text: string): boolean {
  return text.startsWith('/');
}

/**
 * Parse command and arguments
 */
export function parseCommand(text: string): { command: string; args: string[] } {
  const parts = text.slice(1).split(' ');
  const command = parts[0].toLowerCase();
  const args = parts.slice(1).filter(arg => arg.length > 0);
  return { command, args };
}

/**
 * Handle a command
 */
export async function handleCommand(
  message: InternalMessage,
  client: WeChatClient
): Promise<boolean> {
  const text = message.text?.trim() ?? '';
  const { command, args } = parseCommand(text);

  logger.info(`Handling command: /${command} with args: ${args.join(' ')}`);

  const handler = commands.get(command);
  if (handler) {
    try {
      await handler(message, args, client);
      return true;
    } catch (err) {
      logger.error(`Command /${command} failed:`, err);
      await client.sendText(
        message.from,
        `❌ 命令执行失败: ${err instanceof Error ? err.message : String(err)}`,
        message.contextToken
      );
      return true;
    }
  }

  return false;
}

/**
 * Register all built-in commands
 */
export function registerAllCommands(): void {
  // Register built-in commands
  registerCommand('start', async (message, _args, client) => {
    await client.sendText(
      message.from,
      '👋 欢迎使用 WeCode Kimi Bot!\n\n我可以帮你:\n💬 解答技术问题\n📝 编写和审查代码\n🔍 分析和调试问题\n\n直接发送消息开始对话，或使用 /help 查看命令。',
      message.contextToken
    );
  });

  registerCommand('help', handleHelp);
  registerCommand('status', handleStatus);
  registerCommand('projects', handleProjects);
  registerCommand('new', handleNew);
  registerCommand('open', handleOpen);

  registerCommand('clear', async (message, _args, client) => {
    await clearConversation(message.from);
    await client.sendText(message.from, '🗑️ 对话历史已清除', message.contextToken);
  });

  logger.info(`Registered ${commands.size} commands`);
}

export { commands };
