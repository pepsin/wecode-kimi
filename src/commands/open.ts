import type { CommandHandler } from '../wechat/types.js';
import { kimiClient } from '../kimi/client.js';

export const handleOpen: CommandHandler = async (message, args, client) => {
  if (args.length === 0) {
    await client.sendText(
      message.from,
      '❌ 请提供路径\n\n用法: /open <路径> [--create]\n示例:\n/open ~/Projects/myapp\n/open ~/Projects/newapp --create',
      message.contextToken
    );
    return;
  }

  const path = args[0];
  const createDir = args.includes('--create');
  
  if (createDir) {
    await client.sendText(message.from, `🔄 正在创建并打开: ${path}...`, message.contextToken);
  } else {
    await client.sendText(message.from, `🔄 正在打开: ${path}...`, message.contextToken);
  }

  const success = await kimiClient.switchProject(message.from, path, createDir);
  
  if (success) {
    await client.sendText(
      message.from,
      `✅ 已切换到项目: ${path}\n\n你可以开始提问了。`,
      message.contextToken
    );
  } else {
    await client.sendText(
      message.from,
      `❌ 无法打开路径: ${path}\n\n请检查:\n- 路径是否正确\n- 是否有权限访问\n\n如果目录不存在，可以使用:\n/open ${path} --create`,
      message.contextToken
    );
  }
};
