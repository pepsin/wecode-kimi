import type { CommandHandler } from '../wechat/types.js';

export const handleHelp: CommandHandler = async (message, _args, client) => {
  const helpText = `📋 可用命令:

/start - 开始使用
/help - 显示帮助
/status - 查看 Kimi 状态
/projects - 查看项目列表
/open <路径> [--create] - 打开指定目录为项目
/new - 开始新对话
/clear - 清除对话历史

直接发送消息即可与 Kimi 对话。

💡 提示: 使用 --create 可以自动创建不存在的目录`;

  await client.sendText(message.from, helpText, message.contextToken);
};
