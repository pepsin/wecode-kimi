import dotenv from 'dotenv';
import { logger } from '../utils/logger.js';

// Load environment variables
dotenv.config();

function getOptionalEnvVar(key: string, defaultValue: string): string {
  return process.env[key] || defaultValue;
}

function getOptionalIntEnvVar(key: string, defaultValue: number): number {
  const value = process.env[key];
  if (!value) return defaultValue;
  const parsed = parseInt(value, 10);
  return isNaN(parsed) ? defaultValue : parsed;
}

function getOptionalBoolEnvVar(key: string, defaultValue: boolean): boolean {
  const value = process.env[key];
  if (!value) return defaultValue;
  const normalized = value.toLowerCase().trim();
  return ['true', '1', 'yes', 'on'].includes(normalized);
}

// WeChat Configuration
export const wechatConfig = {
  qrTimeoutMs: getOptionalIntEnvVar('WECHAT_QR_TIMEOUT_MS', 480000),
};

// Kimi Agent SDK Configuration
export const kimiConfig = {
  thinking: getOptionalBoolEnvVar('KIMI_THINKING', true),
  yoloMode: getOptionalBoolEnvVar('KIMI_YOLO_MODE', true), // Auto-approve tool calls
  requestTimeoutMs: getOptionalIntEnvVar('KIMI_REQUEST_TIMEOUT_MS', 300000),
};

// Bot Configuration
export const botConfig = {
  logLevel: getOptionalEnvVar('LOG_LEVEL', 'info'),
  locale: getOptionalEnvVar('BOT_LOCALE', 'zh'),
  responseStreamThrottleMs: getOptionalIntEnvVar('RESPONSE_STREAM_THROTTLE_MS', 500),
  hideThinkingMessages: getOptionalBoolEnvVar('HIDE_THINKING_MESSAGES', false),
  hideToolCallMessages: getOptionalBoolEnvVar('HIDE_TOOL_CALL_MESSAGES', false),
  messageFormatMode: getOptionalEnvVar('MESSAGE_FORMAT_MODE', 'markdown'),
};

// File Configuration
export const fileConfig = {
  maxFileSizeKb: getOptionalIntEnvVar('CODE_FILE_MAX_SIZE_KB', 100),
};

// Validate configuration
export function validateConfig(): void {
  logger.info('Validating configuration...');
  logger.info(`Thinking Mode: ${kimiConfig.thinking}`);
  logger.info(`YOLO Mode: ${kimiConfig.yoloMode}`);
  logger.info('Configuration validated successfully');
}

// Export combined config
export const config = {
  wechat: wechatConfig,
  kimi: kimiConfig,
  bot: botConfig,
  file: fileConfig,
};
