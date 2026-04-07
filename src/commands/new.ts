import type { CommandHandler } from '../wechat/types.js';
import { clearConversation } from '../handlers/prompt.js';

export const handleNew: CommandHandler = async (message, _args, client) => {
  await clearConversation(message.from);
  await client.sendText(
    message.from,
    '✅ 已开始新对话\n\n之前的对话历史已清除，你可以开始新的提问。',
    message.contextToken
  );
};
