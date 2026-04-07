import type { InternalMessage, WeChatClient } from '../wechat/types.js';
import { isCommand, handleCommand } from '../commands/index.js';
import { logger } from '../utils/logger.js';
import { sendPrompt, startNewConversation } from './prompt.js';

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

  // It's a regular message - process as prompt
  await handlePrompt(message, client);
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
