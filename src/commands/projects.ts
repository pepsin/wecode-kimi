import type { CommandHandler } from '../wechat/types.js';
import { kimiClient } from '../kimi/client.js';
import { logger } from '../utils/logger.js';

// Store user's current project
export const userCurrentProjects = new Map<string, { name: string; path: string }>();

// Store pending project list for selection (userId -> projects array)
export const pendingProjectSelections = new Map<string, Array<{ name: string; path: string }>>();

export const handleProjects: CommandHandler = async (message, _args, client) => {
  try {
    const projects = await kimiClient.listProjects();

    if (projects.length === 0) {
      await client.sendText(message.from, '📁 暂无项目', message.contextToken);
      return;
    }

    const currentProject = userCurrentProjects.get(message.from);
    const lines = projects.map((p, i) => {
      const isCurrent = currentProject?.path === p.path;
      return `${i + 1}. ${p.name}${isCurrent ? ' ✅' : ''}`;
    });

    const text = `📁 项目列表 (共 ${projects.length} 个)\n\n${lines.join('\n')}\n\n回复数字切换项目。`;

    await client.sendText(message.from, text, message.contextToken);

    // Store project list for number selection
    pendingProjectSelections.set(message.from, projects);
    logger.info(`User ${message.from} viewed ${projects.length} projects`);
  } catch (err) {
    logger.error('Projects command failed:', err);
    await client.sendText(message.from, '❌ 无法获取项目列表', message.contextToken);
  }
};
