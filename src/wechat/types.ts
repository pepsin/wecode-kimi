import type { WeixinMessage } from './protocol-types.js';

/**
 * Application-level types for the WeChat bot
 */

/** WeChat account information */
export interface WeChatAccount {
  accountId: string;
  token: string;
  baseUrl: string;
  userId: string;
  cdnBaseUrl: string;
}

/** Internal message format (platform-agnostic) */
export interface InternalMessage {
  id: string;
  from: string;
  text?: string;
  mediaType?: 'image' | 'voice' | 'video' | 'file';
  mediaPath?: string;
  timestamp: number;
  contextToken?: string;
  raw?: WeixinMessage;
}

/** QR login start result */
export interface QrLoginStartResult {
  qrcodeUrl?: string;
  sessionKey: string;
  message: string;
}

/** QR login wait result */
export interface QrLoginWaitResult {
  connected: boolean;
  accountId?: string;
  botToken?: string;
  userId?: string;
  baseUrl?: string;
  message: string;
}

/** Command handler function type */
export type CommandHandler = (
  message: InternalMessage,
  args: string[],
  client: WeChatClient
) => Promise<void>;

/** WeChat client interface */
export interface WeChatClient {
  /** Account information */
  readonly account: WeChatAccount;

  /** Send a text message */
  sendText(to: string, text: string, contextToken?: string): Promise<void>;

  /** Send a media file */
  sendMedia(
    to: string,
    filePath: string,
    options?: {
      caption?: string;
      contextToken?: string;
      mediaType?: 'image' | 'video' | 'file';
    }
  ): Promise<void>;

  /** Send typing indicator */
  sendTyping(to: string, status: 'typing' | 'cancel'): Promise<void>;

  /** Check if authenticated */
  isAuthenticated(): boolean;

  /** Get account info */
  getAccountInfo(): WeChatAccount | null;
}

/** Response chunk for streaming */
export interface ResponseChunk {
  text: string;
  isComplete: boolean;
}

/** Session information */
export interface SessionInfo {
  id: string;
  title: string;
  directory: string;
}

/** Project information */
export interface ProjectInfo {
  id: string;
  name: string;
  worktree: string;
}

/** Settings stored locally */
export interface BotSettings {
  currentSession?: SessionInfo;
  currentProject?: ProjectInfo;
  model?: {
    providerID: string;
    modelID: string;
    variant?: string;
  };
  agent?: string;
  ttsEnabled?: boolean;
}

/** Tool call information */
export interface ToolCallInfo {
  sessionId: string;
  tool: string;
  description: string;
  hasFileAttachment?: boolean;
}

/** Question from agent */
export interface Question {
  id: string;
  text: string;
  options?: string[];
}

/** Permission request from agent */
export interface PermissionRequest {
  id: string;
  sessionID: string;
  permission: string;
  description: string;
}

/** Pending interaction state */
export type PendingInteraction =
  | { type: 'question'; questions: Question[]; requestID: string }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'selection'; options: string[]; callback: (selected: number) => void };
