import type { WeixinMessage, MessageItem } from './protocol-types.js';
import type { InternalMessage } from './types.js';
import { logger } from '../utils/logger.js';

/**
 * Check if a message item is a media type
 */
function isMediaItem(item: MessageItem): boolean {
  return (
    item.type === 2 || // IMAGE
    item.type === 3 || // VOICE
    item.type === 4 || // FILE
    item.type === 5 // VIDEO
  );
}

/**
 * Extract text body from message items
 */
function extractTextBody(itemList?: MessageItem[]): string {
  if (!itemList?.length) return '';

  for (const item of itemList) {
    // Text message
    if (item.type === 1 && item.text_item?.text != null) {
      const text = String(item.text_item.text);
      const ref = item.ref_msg;

      if (!ref) return text;

      // Quoted media - pass as MediaPath, only include current text as body
      if (ref.message_item && isMediaItem(ref.message_item)) {
        return text;
      }

      // Build quoted context
      const parts: string[] = [];
      if (ref.title) parts.push(ref.title);
      if (ref.message_item) {
        const refBody = extractTextBody([ref.message_item]);
        if (refBody) parts.push(refBody);
      }

      if (!parts.length) return text;
      return `[引用: ${parts.join(' | ')}]\n${text}`;
    }

    // Voice to text - if voice message has text field, use it directly
    if (item.type === 3 && item.voice_item?.text) {
      return item.voice_item.text;
    }
  }

  return '';
}

/**
 * Detect media type from message items
 */
function detectMediaType(itemList?: MessageItem[]): InternalMessage['mediaType'] | undefined {
  if (!itemList?.length) return undefined;

  for (const item of itemList) {
    switch (item.type) {
      case 2: // IMAGE
        return 'image';
      case 3: // VOICE
        return 'voice';
      case 4: // FILE
        return 'file';
      case 5: // VIDEO
        return 'video';
    }
  }

  return undefined;
}

/**
 * Check if message has downloadable media
 */
/**
 * Convert WeixinMessage to internal message format
 */
export function convertWeChatMessage(msg: WeixinMessage, _accountId: string): InternalMessage {
  const fromUserId = msg.from_user_id ?? '';

  const internalMessage: InternalMessage = {
    id: `msg-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    from: fromUserId,
    text: extractTextBody(msg.item_list),
    mediaType: detectMediaType(msg.item_list),
    timestamp: msg.create_time_ms ?? Date.now(),
    contextToken: msg.context_token,
    raw: msg,
  };

  // Log conversion
  logger.debug('Converted WeChat message:', {
    id: internalMessage.id,
    from: internalMessage.from,
    textLength: internalMessage.text?.length ?? 0,
    mediaType: internalMessage.mediaType,
  });

  return internalMessage;
}

/**
 * Extract context token from message
 */
export function extractContextToken(msg: InternalMessage): string | undefined {
  return msg.contextToken;
}

/**
 * Parse command from text
 */
export function parseCommand(text: string): { command: string; args: string[] } {
  const parts = text.trim().slice(1).split(/\s+/);
  return {
    command: parts[0].toLowerCase(),
    args: parts.slice(1),
  };
}

/**
 * Generate a message ID
 */
export function generateMessageId(): string {
  return `wecode-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}
