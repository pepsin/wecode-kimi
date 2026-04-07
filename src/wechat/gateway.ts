import EventEmitter from 'events';
import type { WeChatAccount, WeChatClient } from './types.js';
import { convertWeChatMessage } from './bridge.js';
import type { GetUpdatesResp, WeixinMessage, GetUpdatesReq } from './protocol-types.js';
import { API_ENDPOINTS } from './protocol-types.js';
import { logger } from '../utils/logger.js';

/**
 * Build base info for API requests
 */
function buildBaseInfo(): { channel_version: string } {
  return { channel_version: '1.0.0' };
}

/**
 * Build headers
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
 * Get updates from API
 */
async function getUpdates(
  baseUrl: string,
  token: string,
  request: GetUpdatesReq,
  timeoutMs: number = 35000
): Promise<GetUpdatesResp> {
  const url = new URL(API_ENDPOINTS.getUpdates, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const body = JSON.stringify({
    get_updates_buf: request.get_updates_buf ?? '',
    base_info: buildBaseInfo(),
  });

  logger.debug(`POST ${url.toString()}`);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        ...buildHeaders(token),
        'Content-Length': String(Buffer.byteLength(body, 'utf-8')),
      },
      body,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`HTTP ${response.status}: ${text}`);
    }

    const result = (await response.json()) as GetUpdatesResp;

    // if (result.ret !== undefined && result.ret !== 0) {
    logger.warn(`getUpdates error response: ${JSON.stringify(result)}`);
    // }

    return result;
  } catch (err) {
    clearTimeout(timeout);

    // Handle abort error (timeout)
    if (err instanceof Error && err.name === 'AbortError') {
      logger.debug(`getUpdates: client-side timeout after ${timeoutMs}ms`);
      return { ret: 0, msgs: [], get_updates_buf: request.get_updates_buf };
    }

    throw err;
  }
}

/**
 * WeChat Gateway - handles long-polling message receiving
 */
export class WeChatGateway extends EventEmitter {
  private account: WeChatAccount;
  private abortController: AbortController | null = null;
  private isRunning = false;
  private syncBuf: string = '';
  private consecutiveErrors = 0;
  private readonly MAX_CONSECUTIVE_ERRORS = 3;
  private readonly RETRY_DELAY_MS = 2000;
  private readonly ERROR_BACKOFF_MS = 30000;

  constructor(account: WeChatAccount, _client: WeChatClient) {
    super();
    this.account = account;
  }

  /**
   * Start the gateway
   */
  async start(): Promise<void> {
    if (this.isRunning) {
      logger.warn('Gateway is already running');
      return;
    }

    this.isRunning = true;
    this.abortController = new AbortController();

    logger.info('Starting WeChat gateway...');
    this.emit('connected');

    // Main polling loop
    while (this.isRunning && !this.abortController.signal.aborted) {
      try {
        await this.pollMessages();
        this.consecutiveErrors = 0; // Reset on success
      } catch (err) {
        this.consecutiveErrors++;

        const error = err instanceof Error ? err : new Error(String(err));
        logger.error(
          `Gateway error (${this.consecutiveErrors}/${this.MAX_CONSECUTIVE_ERRORS}):`,
          error
        );

        // Emit error event
        this.emit('error', error);

        // Check if we should back off
        if (this.consecutiveErrors >= this.MAX_CONSECUTIVE_ERRORS) {
          logger.warn(`Max consecutive errors reached, backing off for ${this.ERROR_BACKOFF_MS}ms`);
          await this.sleep(this.ERROR_BACKOFF_MS);
          this.consecutiveErrors = 0;
        } else {
          // Short retry delay
          await this.sleep(this.RETRY_DELAY_MS);
        }
      }
    }

    this.isRunning = false;
    this.emit('disconnected');
    logger.info('WeChat gateway stopped');
  }

  /**
   * Stop the gateway
   */
  stop(): void {
    logger.info('Stopping WeChat gateway...');
    this.isRunning = false;
    this.abortController?.abort();
  }

  /**
   * Check if gateway is running
   */
  isActive(): boolean {
    return this.isRunning;
  }

  /**
   * Poll for new messages
   */
  private async pollMessages(): Promise<void> {
    logger.debug('Polling for messages...');

    const response = await this.fetchUpdates();

    // Check for errors - WeChat can return errors via ret or errcode
    const hasRetError = response.ret !== undefined && response.ret !== 0;
    const hasErrcodeError = response.errcode !== undefined && response.errcode !== 0;
    if (hasRetError || hasErrcodeError) {
      // Handle session expired (errcode 10000 or -14)
      if (response.errcode === 10000 || response.errcode === -14) {
        logger.error(`Session expired (errcode=${response.errcode}), need to re-authenticate`);
        this.emit('sessionExpired', new Error(`Session expired: ${response.errmsg}`));
        throw new Error('Session expired');
      }

      logger.warn(
        `API error: ret=${response.ret}, errcode=${response.errcode}, errmsg=${response.errmsg}`
      );
      return;
    }

    // Update sync buffer for next request
    if (response.get_updates_buf) {
      this.syncBuf = response.get_updates_buf;
    }

    // Process messages
    if (response.msgs && response.msgs.length > 0) {
      logger.info(`Received ${response.msgs.length} message(s)`);

      for (const msg of response.msgs) {
        await this.processMessage(msg);
      }
    }

    // Use server-suggested timeout if provided
    const timeoutMs = response.longpolling_timeout_ms ?? 35000;
    logger.debug(`Next poll in ${timeoutMs}ms`);
  }

  /**
   * Fetch updates from API
   */
  private async fetchUpdates(): Promise<GetUpdatesResp> {
    return getUpdates(
      this.account.baseUrl,
      this.account.token,
      { get_updates_buf: this.syncBuf },
      35000
    );
  }

  /**
   * Process a single message
   */
  private async processMessage(msg: WeixinMessage): Promise<void> {
    try {
      // Convert to internal format
      const internalMessage = convertWeChatMessage(msg, this.account.accountId);

      logger.info(`Processing message from ${internalMessage.from}:`, {
        textLength: internalMessage.text?.length ?? 0,
        mediaType: internalMessage.mediaType,
      });

      // Emit message event
      this.emit('message', internalMessage);
    } catch (err) {
      logger.error('Failed to process message:', err);
    }
  }

  /**
   * Sleep helper
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Create a new gateway instance
 */
export function createGateway(account: WeChatAccount, client: WeChatClient): WeChatGateway {
  return new WeChatGateway(account, client);
}
