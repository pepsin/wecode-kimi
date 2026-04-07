import type { CommandHandler } from '../wechat/types.js';
import { kimiClient } from '../kimi/client.js';

export const handleStatus: CommandHandler = async (message, _args, client) => {
  const isHealthy = await kimiClient.checkHealth();
  
  if (isHealthy) {
    const project = await kimiClient.getCurrentProject();
    const statusText = project 
      ? `✅ Kimi Web 运行正常\n📁 当前项目: ${project.name}\n📂 路径: ${project.path}`
      : '✅ Kimi Web 运行正常\n📁 当前项目: 无';
    await client.sendText(message.from, statusText, message.contextToken);
  } else {
    await client.sendText(
      message.from,
      '❌ 无法连接到 Kimi Web\n\n请确保已运行:\n  kimi web',
      message.contextToken
    );
  }
};
