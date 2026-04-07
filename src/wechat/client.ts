import type { WeChatAccount, WeChatClient as IWeChatClient } from './types.js';
import { logger } from '../utils/logger.js';
import {
  uploadImageToCdn,
  uploadVideoToCdn,
  uploadFileAttachmentToCdn,
  detectMediaTypeFromPath,
} from './cdn.js';
import type {
  SendMessageReq,
  SendTypingReq,
  GetConfigResp,
  MessageItem,
} from './protocol-types.js';
import {
  MessageType,
  MessageState,
  MessageItemType,
  TypingStatus,
  API_ENDPOINTS,
} from './protocol-types.js';

/**
 * API endpoints
 */
/**
 * Default timeouts
 */
const DEFAULT_TIMEOUT = 15000;
const CONFIG_TIMEOUT = 10000;

/**
 * Build base info for API requests
 */
function buildBaseInfo(): { channel_version: string } {
  return { channel_version: '1.0.0' };
}

/**
 * Build common headers
 */
function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

/**
 * Make POST request to API
 */
async function apiPost<T>(
  baseUrl: string,
  endpoint: string,
  body: unknown,
  token?: string,
  timeoutMs: number = DEFAULT_TIMEOUT
): Promise<T> {
  const url = new URL(endpoint, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const headers = buildHeaders(token);
  const bodyStr = JSON.stringify({
    ...(body as Record<string, unknown>),
    base_info: buildBaseInfo(),
  });

  logger.debug(`POST ${url.toString()}`);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Length': String(Buffer.byteLength(bodyStr, 'utf-8')),
      },
      body: bodyStr,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HTTP ${response.status}: ${text}`);
    }

    return (await response.json()) as T;
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}

/**
 * Send message API
 */
async function sendMessageApi<T>(baseUrl: string, token: string, body: SendMessageReq): Promise<T> {
  return await apiPost<T>(baseUrl, API_ENDPOINTS.sendMessage, body, token);
}

/**
 * Send typing API
 */
async function sendTypingApi(baseUrl: string, token: string, body: SendTypingReq): Promise<void> {
  await apiPost(baseUrl, API_ENDPOINTS.sendTyping, body, token, CONFIG_TIMEOUT);
}

/**
 * Get config API
 */
async function getConfigApi(
  baseUrl: string,
  token: string,
  ilinkUserId: string,
  contextToken?: string
): Promise<GetConfigResp> {
  return apiPost<GetConfigResp>(
    baseUrl,
    API_ENDPOINTS.getConfig,
    {
      ilink_user_id: ilinkUserId,
      context_token: contextToken,
    },
    token,
    CONFIG_TIMEOUT
  );
}

/**
 * Generate a unique client ID for messages
 */
function generateClientId(): string {
  return `wecode-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Send one or more MessageItems (optionally preceded by a text caption) downstream.
 * Each item is sent as its own request so that item_list always has exactly one entry.
 */
async function sendMediaItems(params: {
  to: string;
  text: string;
  mediaItem: MessageItem;
  account: WeChatAccount;
  contextToken?: string;
  label: string;
}): Promise<{ messageId: string }> {
  const { to, mediaItem, account, contextToken, label } = params;

  const items: MessageItem[] = [];
  items.push(mediaItem);

  let lastClientId = '';
  for (const item of items) {
    lastClientId = generateClientId();
    const req: SendMessageReq = {
      msg: {
        from_user_id: '',
        to_user_id: to,
        client_id: lastClientId,
        message_type: MessageType.BOT,
        message_state: MessageState.FINISH,
        item_list: [item],
        context_token: contextToken ?? undefined,
      },
    };
    try {
      const response =
        (await sendMessageApi<{
          ret?: number;
          errcode?: number;
          errmsg?: string;
        }>(account.baseUrl, account.token, req)) ?? {};
      // Check for errors - WeChat can return errors via ret or errcode
      const hasRetError = response.ret !== undefined && response.ret !== 0;
      const hasErrcodeError = response.errcode !== undefined && response.errcode !== 0;
      if (hasRetError || hasErrcodeError) {
        throw new Error(
          `sendMessage API error: ret=${response.ret} errcode=${response.errcode ?? 'n/a'} errmsg=${response.errmsg ?? 'n/a'} (contextToken=${contextToken ?? 'none'})`
        );
      }
    } catch (err) {
      logger.error(`${label}: failed to=${to} clientId=${lastClientId} err=${String(err)}`);
      throw err;
    }
  }

  logger.info(`${label}: success to=${to} clientId=${lastClientId}`);
  return { messageId: lastClientId };
}

/**
 * WeChat API client implementation
 */
export class WeChatClient implements IWeChatClient {
  private _account: WeChatAccount;
  private _typingTicket: string | null = null;
  // Buffer to track sent messages for duplicate detection (10 second window)
  private _sentMessageBuffer: Map<string, number> = new Map();
  private static readonly DEDUP_WINDOW_MS = 10000; // 10 seconds

  constructor(account: WeChatAccount) {
    this._account = account;
  }

  get account(): WeChatAccount {
    return this._account;
  }

  /**
   * Check if this message is a duplicate (sent within the last 10 seconds)
   */
  private _isDuplicateMessage(to: string, text: string): boolean {
    const key = `${to}:${text}`;
    const now = Date.now();
    const lastSent = this._sentMessageBuffer.get(key);

    if (lastSent && now - lastSent < WeChatClient.DEDUP_WINDOW_MS) {
      return true;
    }

    // Update buffer
    this._sentMessageBuffer.set(key, now);

    // Clean up old entries
    this._cleanupMessageBuffer();

    return false;
  }

  /**
   * Clean up expired entries from the message buffer
   */
  private _cleanupMessageBuffer(): void {
    const now = Date.now();
    const cutoff = now - WeChatClient.DEDUP_WINDOW_MS;

    for (const [key, timestamp] of this._sentMessageBuffer.entries()) {
      if (timestamp < cutoff) {
        this._sentMessageBuffer.delete(key);
      }
    }
  }

  /**
   * Get or refresh typing ticket
   */
  private async getTypingTicket(to: string, contextToken?: string): Promise<string | null> {
    if (this._typingTicket) {
      return this._typingTicket;
    }

    try {
      const resp = await getConfigApi(this._account.baseUrl, this._account.token, to, contextToken);

      if (resp.typing_ticket) {
        this._typingTicket = resp.typing_ticket;
        return this._typingTicket;
      }
    } catch (err) {
      logger.warn('Failed to get typing ticket:', err);
    }

    return null;
  }

  /**
   * Send a text message
   */
  async sendText(to: string, text: string, contextToken?: string): Promise<void> {
    if (!text.trim()) {
      logger.warn('Attempted to send empty text message');
      return;
    }

    // Check for duplicate messages in the 10 second window
    if (this._isDuplicateMessage(to, text)) {
      logger.warn(`Duplicate message detected, skipping: ${text.slice(0, 50)}...`);
      return;
    }
    await this._sendSingleText(to, text, contextToken);
  }

  /**
   * Send a single text message (internal helper)
   */
  private async _sendSingleText(to: string, text: string, contextToken?: string): Promise<void> {
    const clientId = generateClientId();

    try {
      const response =
        (await sendMessageApi<{
          ret?: number;
          errcode?: number;
          errmsg?: string;
        }>(this._account.baseUrl, this._account.token, {
          msg: {
            from_user_id: '',
            to_user_id: to,
            client_id: clientId,
            message_type: MessageType.BOT,
            message_state: MessageState.FINISH,
            item_list: [
              {
                type: MessageItemType.TEXT,
                text_item: { text },
              },
            ],
            context_token: contextToken,
          },
        })) ?? {};

      // Check for errors - WeChat can return errors via ret or errcode
      const hasRetError = response.ret !== undefined && response.ret !== 0;
      const hasErrcodeError = response.errcode !== undefined && response.errcode !== 0;
      if (hasRetError || hasErrcodeError) {
        throw new Error(
          `sendMessage API error: ret=${response.ret} errcode=${response.errcode ?? 'n/a'} errmsg=${response.errmsg ?? 'n/a'} (contextToken=${contextToken ?? 'none'})`
        );
      }

      logger.debug(`Sent text message to ${to} [${contextToken}]: ${text.slice(0, 50)}...`);
      logger.debug(`Response ${JSON.stringify(response)}`);
    } catch (err) {
      logger.error(`Failed to send text message to ${to}:`, err);
      throw err;
    }
  }

  /**
   * Send a media file (image, video, or document)
   * Uploads to CDN and sends the message with CDN reference
   */
  async sendMedia(
    to: string,
    filePath: string,
    options?: {
      caption?: string;
      contextToken?: string;
      mediaType?: 'image' | 'video' | 'file';
    }
  ): Promise<void> {
    try {
      // Detect media type from file extension if not provided
      const detectedType = options?.mediaType || detectMediaTypeFromPath(filePath);
      const caption = options?.caption || '';

      logger.info(`sendMedia: uploading ${detectedType} filePath=${filePath} to=${to}`);

      let uploaded;
      if (detectedType === 'image') {
        uploaded = await uploadImageToCdn({
          filePath,
          toUserId: to,
          account: this._account,
        });
      } else if (detectedType === 'video') {
        uploaded = await uploadVideoToCdn({
          filePath,
          toUserId: to,
          account: this._account,
        });
      } else {
        // File attachment
        const fileName = filePath.split('/').pop() || 'file';
        uploaded = await uploadFileAttachmentToCdn({
          filePath,
          fileName,
          toUserId: to,
          account: this._account,
        });
      }

      logger.info(
        `sendMedia: ${detectedType} upload done filekey=${uploaded.filekey} size=${uploaded.fileSize}`
      );

      // Build the appropriate message item
      let mediaItem: MessageItem;

      if (detectedType === 'image') {
        mediaItem = {
          type: MessageItemType.IMAGE,
          image_item: {
            media: {
              encrypt_query_param: uploaded.downloadEncryptedQueryParam,
              aes_key: Buffer.from(uploaded.aeskey).toString('base64'),
              encrypt_type: 1,
            },
            mid_size: uploaded.fileSizeCiphertext,
          },
        };
      } else if (detectedType === 'video') {
        mediaItem = {
          type: MessageItemType.VIDEO,
          video_item: {
            media: {
              encrypt_query_param: uploaded.downloadEncryptedQueryParam,
              aes_key: Buffer.from(uploaded.aeskey).toString('base64'),
              encrypt_type: 1,
            },
            video_size: uploaded.fileSizeCiphertext,
          },
        };
      } else {
        // File attachment
        const fileName = filePath.split('/').pop() || 'file';
        mediaItem = {
          type: MessageItemType.FILE,
          file_item: {
            media: {
              encrypt_query_param: uploaded.downloadEncryptedQueryParam,
              aes_key: Buffer.from(uploaded.aeskey).toString('base64'),
              encrypt_type: 1,
            },
            file_name: fileName,
            len: String(uploaded.fileSize),
          },
        };
      }

      // Send the message(s)
      await sendMediaItems({
        to,
        text: caption,
        mediaItem,
        account: this._account,
        contextToken: options?.contextToken,
        label: `sendMedia[${detectedType}]`,
      });

      logger.info(`Media sent successfully to ${to}: ${detectedType}`);
    } catch (err) {
      logger.error(`Failed to send media to ${to}:`, err);

      // Log more details about the error
      if (err instanceof Error) {
        logger.error(`Error details: ${err.message}`);
        logger.error(`Error stack: ${err.stack}`);
      } else {
        logger.error(`Error type: ${typeof err}`);
        logger.error(`Error value:`, JSON.stringify(err, null, 2));
      }

      // Fallback: send text message about the error
      const errorMessage = options?.caption
        ? `${options.caption}\n\n[Error: Could not send file]`
        : '[Error: Could not send file]';

      await this.sendText(to, errorMessage, options?.contextToken);
      throw err;
    }
  }

  /**
   * Send typing indicator
   */
  async sendTyping(to: string, status: 'typing' | 'cancel'): Promise<void> {
    try {
      const typingTicket = await this.getTypingTicket(to);

      if (!typingTicket) {
        logger.debug('No typing ticket available, skipping typing indicator');
        return;
      }

      await sendTypingApi(this._account.baseUrl, this._account.token, {
        ilink_user_id: to,
        typing_ticket: typingTicket,
        status: status === 'typing' ? TypingStatus.TYPING : TypingStatus.CANCEL,
      });

      logger.debug(`Sent typing ${status} to ${to}`);
    } catch (err) {
      // Typing indicator failures are not critical
      logger.debug(`Failed to send typing ${status}:`, err);
    }
  }

  /**
   * Check if authenticated
   */
  isAuthenticated(): boolean {
    return !!this._account.token;
  }

  /**
   * Get account info
   */
  getAccountInfo(): WeChatAccount | null {
    return this._account;
  }
}

/**
 * Create a new WeChat client
 */
export function createWeChatClient(account: WeChatAccount): WeChatClient {
  return new WeChatClient(account);
}
