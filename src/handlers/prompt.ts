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
 * 
 * WeChat has a 9 reply context token limitation.
 * We reserve 2 slots for final response, so max 7 intermediate messages.
 */
export async function sendPrompt(
  userId: string,
  promptText: string,
  contextToken: string | undefined,
  client: WeChatClient
): Promise<void> {
  let fullResponse = '';
  let lastSentChunk = '';
  const throttleMs = 1500; // Send update every 1.5 seconds (less frequent to save slots)
  let lastSendTime = Date.now();
  let chunkReceived = false;
  let typingInterval: NodeJS.Timeout | null = null;
  let messageCount = 0;
  const MAX_INTERMEDIATE_MESSAGES = 5; // Leave 4 slots buffer (2 for final + 2 safety)

  // Collect all thinking content
  let allThinkingContent = '';

  try {
    // Send typing indicator
    await client.sendTyping(userId, 'typing');
    logger.debug(`Starting chat stream for user ${userId}`);

    // Periodically refresh typing indicator (every 4 seconds) until first chunk arrives
    // This doesn't count against the reply limit
    typingInterval = setInterval(async () => {
      if (!chunkReceived) {
        try {
          await client.sendTyping(userId, 'typing');
          logger.debug('Refreshed typing indicator');
        } catch (e) {
          // Ignore typing errors
        }
      }
    }, 4000);

    // Stream response from Kimi
    let chunkCount = 0;
    
    for await (const chunk of kimiClient.chatStream(userId, [{ role: 'user', content: promptText }])) {
      // Mark that we've received at least one chunk
      if (!chunkReceived) {
        chunkReceived = true;
        logger.debug('First chunk received, stopping typing refresh');
      }

      chunkCount++;
      
      // Handle different chunk types
      if (chunk.type === 'tool') {
        // Skip tool calling messages - don't send to user
        logger.debug(`Skipping tool chunk: ${chunk.content}`);
        continue;
      }
      
      if (chunk.type === 'think') {
        // Collect all thinking content
        allThinkingContent += chunk.content;
        logger.debug(`Received think chunk ${chunkCount}, total thinking: ${allThinkingContent.length} chars`);
        continue;
      }
      
      // Regular text content
      fullResponse += chunk.content;
      logger.debug(`Received text chunk ${chunkCount}: ${chunk.content.slice(0, 30)}...`);

      // Send text updates independently (not batched with think content)
      const now = Date.now();
      const shouldSendUpdate = (
        now - lastSendTime >= throttleMs && 
        fullResponse !== lastSentChunk &&
        messageCount < MAX_INTERMEDIATE_MESSAGES &&
        chunk.content.length >= 5  // Skip text chunks shorter than 5 chars
      );
      
      if (shouldSendUpdate) {
        await client.sendText(userId, fullResponse, contextToken);
        lastSentChunk = fullResponse;
        lastSendTime = now;
        messageCount++;
        logger.debug(`Sent intermediate update ${messageCount}/${MAX_INTERMEDIATE_MESSAGES}`);
      }
    }

    logger.debug(`Stream complete, total chunks: ${chunkCount}, thinking: ${allThinkingContent.length} chars, response: ${fullResponse.length} chars, messages sent: ${messageCount}`);

    // First send all thinking content as one message (if any)
    if (allThinkingContent) {
      await client.sendText(userId, '💭 ' + allThinkingContent, contextToken);
      messageCount++;
      logger.debug(`Sent combined thinking message (${allThinkingContent.length} chars)`);
    }

    // Then send final text response
    if (fullResponse) {
      await client.sendText(userId, fullResponse, contextToken);
    } else if (!allThinkingContent) {
      // If no text and no thinking content was received
      await client.sendText(userId, '❌ 没有收到响应', contextToken);
    }
  } catch (error) {
    logger.error('Kimi chat error:', error);
    await client.sendText(userId, `❌ 处理失败: ${error instanceof Error ? error.message : String(error)}`, contextToken);
  } finally {
    // Clear typing interval
    if (typingInterval) {
      clearInterval(typingInterval);
    }
    // Cancel typing indicator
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
