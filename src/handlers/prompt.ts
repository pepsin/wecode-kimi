import type { WeChatClient } from '../wechat/types.js';
import { logger } from '../utils/logger.js';
import { kimiClient } from '../kimi/client.js';

/**
 * Clear conversation history for a user (closes session)
 */
export async function clearConversation(userId: string): Promise<void> {
  await kimiClient.startNewConversation(userId);
}

/**
 * Send a prompt to Kimi and stream the response
 */
export async function sendPrompt(
  userId: string,
  promptText: string,
  contextToken: string | undefined,
  client: WeChatClient
): Promise<void> {
  let fullResponse = '';
  let lastSentChunk = '';
  const throttleMs = 1000; // Send update every 1 second
  let lastSendTime = Date.now();

  try {
    // Send typing indicator
    await client.sendTyping(userId, 'typing');
    logger.debug(`Starting chat stream for user ${userId}`);

    // Stream response from Kimi
    let chunkCount = 0;
    for await (const chunk of kimiClient.chatStream(userId, [{ role: 'user', content: promptText }])) {
      chunkCount++;
      fullResponse += chunk;
      logger.debug(`Received chunk ${chunkCount}: ${chunk.slice(0, 30)}...`);

      // Throttle message updates
      const now = Date.now();
      if (now - lastSendTime >= throttleMs && fullResponse !== lastSentChunk) {
        await client.sendText(userId, fullResponse + ' ⏳', contextToken);
        lastSentChunk = fullResponse;
        lastSendTime = now;
      }
    }

    logger.debug(`Stream complete, total chunks: ${chunkCount}, response length: ${fullResponse.length}`);

    // Send final response
    if (fullResponse) {
      await client.sendText(userId, fullResponse, contextToken);
    } else {
      await client.sendText(userId, '❌ 没有收到响应', contextToken);
    }
  } catch (error) {
    logger.error('Kimi chat error:', error);
    await client.sendText(userId, `❌ 处理失败: ${error instanceof Error ? error.message : String(error)}`, contextToken);
  } finally {
    await client.sendTyping(userId, 'cancel');
  }
}

/**
 * Start a new conversation
 */
export async function startNewConversation(
  userId: string,
  contextToken: string | undefined,
  client: WeChatClient
): Promise<void> {
  await clearConversation(userId);
  await client.sendText(userId, '✅ 已开始新对话', contextToken);
}
