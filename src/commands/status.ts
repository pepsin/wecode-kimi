import type { CommandHandler } from '../wechat/types.js';
import { kimiClient } from '../kimi/client.js';

export const handleStatus: CommandHandler = async (message, _args, client) => {
  const isHealthy = await kimiClient.checkHealth();
  
  if (isHealthy) {
    const project = await kimiClient.getCurrentProject(message.from);
    const statusText = project 
      ? `✅ Kimi Agent SDK 运行正常\n📁 当前项目: ${project.name}\n📂 路径: ${project.path}`
      : '✅ Kimi Agent SDK 运行正常\n📁 当前项目: 无';
    await client.sendText(message.from, statusText, message.contextToken);
  } else {
    await client.sendText(
      message.from,
      '❌ 无法连接到 Kimi CLI\n\n请确保已安装并配置 Kimi CLI:\n  https://code.kimi.com',
      message.contextToken
    );
  }
};
