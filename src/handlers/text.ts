import type { InternalMessage, WeChatClient } from '../wechat/types.js';
import { isCommand, handleCommand } from '../commands/index.js';
import { logger } from '../utils/logger.js';
import { sendPrompt, startNewConversation } from './prompt.js';
import { pendingProjectSelections, userCurrentProjects } from '../commands/projects.js';
import { kimiClient } from '../kimi/client.js';

/**
 * Handle text messages from users
 */
export async function handleTextMessage(
  message: InternalMessage,
  client: WeChatClient
): Promise<void> {
  if (!message.text) {
    logger.debug('Received empty text message');
    return;
  }

  const text = message.text.trim();
  logger.info(`Received text from ${message.from}: ${text.slice(0, 50)}...`);

  // Check if it's a command
  if (isCommand(text)) {
    const handled = await handleCommand(message, client);
    if (!handled) {
      logger.warn(`Command not handled: ${text}`);
    }
    return;
  }

  // Check if this is a project selection (number after viewing /projects)
  const pendingProjects = pendingProjectSelections.get(message.from);
  if (pendingProjects) {
    const selectedIndex = parseInt(text, 10);
    if (!isNaN(selectedIndex) && selectedIndex >= 1 && selectedIndex <= pendingProjects.length) {
      const selectedProject = pendingProjects[selectedIndex - 1];
      await handleProjectSwitch(message, client, selectedProject);
      pendingProjectSelections.delete(message.from);
      return;
    }
    // Clear pending selection if user sends non-number
    pendingProjectSelections.delete(message.from);
  }

  // It's a regular message - process as prompt
  await handlePrompt(message, client);
}

/**
 * Handle project switch after user selects a number
 */
async function handleProjectSwitch(
  message: InternalMessage,
  client: WeChatClient,
  project: { name: string; path: string }
): Promise<void> {
  logger.info(`User ${message.from} switching to project: ${project.name}`);
  
  try {
    const success = await kimiClient.switchProject(message.from, project.path);
    if (success) {
      userCurrentProjects.set(message.from, project);
      await client.sendText(message.from, `✅ 已切换到项目: ${project.name}`, message.contextToken);
    } else {
      await client.sendText(message.from, `❌ 切换项目失败`, message.contextToken);
    }
  } catch (err) {
    logger.error('Failed to switch project:', err);
    await client.sendText(message.from, `❌ 切换项目失败: ${err instanceof Error ? err.message : String(err)}`, message.contextToken);
  }
}

/**
 * Process a user prompt via Kimi
 */
async function handlePrompt(message: InternalMessage, client: WeChatClient): Promise<void> {
  logger.info(`Processing prompt from ${message.from}: ${message.text?.slice(0, 80)}`);
  await sendPrompt(message.from, message.text ?? '', message.contextToken, client);
}

/**
 * Handle voice messages (voice-to-text)
 */
export async function handleVoiceMessage(
  message: InternalMessage,
  client: WeChatClient
): Promise<void> {
  logger.info(`Received voice message from ${message.from}`);

  // If the message has text (voice-to-text transcription), use it
  if (message.text) {
    logger.info(`Voice transcribed to: ${message.text}`);
    await handleTextMessage(message, client);
    return;
  }

  // Otherwise, inform user that voice needs transcription
  await client.sendText(
    message.from,
    '🎤 收到语音消息，但无法识别内容。请直接发送文字消息。',
    message.contextToken
  );
}

/**
 * Handle media messages (images, files, videos)
 */
export async function handleMediaMessage(
  message: InternalMessage,
  client: WeChatClient
): Promise<void> {
  logger.info(`Received ${message.mediaType} message from ${message.from}`);

  const mediaTypeNames: Record<string, string> = {
    image: '图片',
    voice: '语音',
    video: '视频',
    file: '文件',
  };

  const mediaName = mediaTypeNames[message.mediaType ?? ''] ?? '媒体';

  const response = message.text
    ? `收到${mediaName}消息，附言: ${message.text}`
    : `收到${mediaName}消息`;

  await client.sendText(message.from, response, message.contextToken);
}

// Re-export for backwards compatibility
export { startNewConversation, sendPrompt };
