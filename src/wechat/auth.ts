import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { WeChatAccount, QrLoginStartResult, QrLoginWaitResult } from './types.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';

// Default API endpoints
const DEFAULT_BASE_URL = 'https://ilinkai.weixin.qq.com';
const CDN_BASE_URL = 'https://novac2c.cdn.weixin.qq.com/c2c';
const BOT_TYPE = '3';

/**
 * Get the state directory for storing account data
 */
function getStateDir(): string {
  return path.join(os.homedir(), '.wecode');
}

/**
 * Get the account file path
 */
function getAccountFilePath(accountId: string): string {
  return path.join(getStateDir(), 'accounts', `${accountId}.json`);
}

/**
 * Get the account index file path
 */
function getAccountIndexPath(): string {
  return path.join(getStateDir(), 'accounts.json');
}

/**
 * List all indexed account IDs
 */
export function listAccountIds(): string[] {
  try {
    const filePath = getAccountIndexPath();
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  } catch {
    return [];
  }
}

/**
 * Register an account ID in the index
 */
export function registerAccountId(accountId: string): void {
  const stateDir = getStateDir();
  fs.mkdirSync(stateDir, { recursive: true });

  const existing = listAccountIds();
  if (existing.includes(accountId)) return;

  const updated = [...existing, accountId];
  fs.writeFileSync(getAccountIndexPath(), JSON.stringify(updated, null, 2), 'utf-8');
}

/**
 * Load account data from disk
 */
export function loadAccount(accountId: string): WeChatAccount | null {
  try {
    const filePath = getAccountFilePath(accountId);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(raw) as WeChatAccount;
    return data;
  } catch (err) {
    logger.error(`Failed to load account ${accountId}:`, err);
    return null;
  }
}

/**
 * Save account data to disk
 */
export function saveAccount(account: WeChatAccount): void {
  const stateDir = getStateDir();
  const accountsDir = path.join(stateDir, 'accounts');
  fs.mkdirSync(accountsDir, { recursive: true });

  const filePath = getAccountFilePath(account.accountId);
  fs.writeFileSync(filePath, JSON.stringify(account, null, 2), 'utf-8');

  // Set restrictive permissions
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best effort
  }

  registerAccountId(account.accountId);
  logger.info(`Account ${account.accountId} saved successfully`);
}

/**
 * Delete an account
 */
export function deleteAccount(accountId: string): void {
  try {
    const filePath = getAccountFilePath(accountId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      logger.info(`Account ${accountId} deleted`);
    }

    // Also remove from index
    const indexPath = getAccountIndexPath();
    if (fs.existsSync(indexPath)) {
      const accountIds = listAccountIds();
      const updatedIds = accountIds.filter((id: string) => id !== accountId);
      fs.writeFileSync(indexPath, JSON.stringify(updatedIds, null, 2), 'utf-8');
    }
  } catch (err) {
    logger.error(`Failed to delete account ${accountId}:`, err);
  }
}

/**
 * Check if any account is saved
 */
export function hasSavedAccount(): boolean {
  const accountIds = listAccountIds();
  return accountIds.length > 0 && accountIds.some((id) => loadAccount(id) !== null);
}

/**
 * Get the first available account
 */
export function getFirstAccount(): WeChatAccount | null {
  const accountIds = listAccountIds();
  for (const id of accountIds) {
    const account = loadAccount(id);
    if (account) return account;
  }
  return null;
}

/**
 * Fetch QR code from API
 */
async function fetchQRCode(): Promise<{ qrcode: string; qrcode_img_content: string }> {
  const url = `${DEFAULT_BASE_URL}/ilink/bot/get_bot_qrcode?bot_type=${BOT_TYPE}`;

  logger.info('Fetching QR code from WeChat API...');

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch QR code: ${response.status}`);
  }

  const data = (await response.json()) as { qrcode: string; qrcode_img_content: string };
  return data;
}

/**
 * Poll QR code status
 */
async function pollQRStatus(qrcode: string): Promise<{
  status: string;
  bot_token?: string;
  ilink_bot_id?: string;
  baseurl?: string;
  ilink_user_id?: string;
}> {
  const url = `${DEFAULT_BASE_URL}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to poll QR status: ${response.status}`);
  }

  const data = (await response.json()) as {
    status: string;
    bot_token?: string;
    ilink_bot_id?: string;
    baseurl?: string;
    ilink_user_id?: string;
  };
  return data;
}

/**
 * Start QR code login flow
 */
export async function startQrLogin(): Promise<QrLoginStartResult> {
  try {
    const qrResponse = await fetchQRCode();

    return {
      qrcodeUrl: qrResponse.qrcode_img_content,
      sessionKey: qrResponse.qrcode,
      message: '请使用微信扫描以下二维码完成登录',
    };
  } catch (err) {
    logger.error('Failed to start QR login:', err);
    return {
      sessionKey: '',
      message: `启动登录失败: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Wait for QR code scan and login completion
 */
export async function waitForQrLogin(
  sessionKey: string,
  timeoutMs: number = config.wechat.qrTimeoutMs
): Promise<QrLoginWaitResult> {
  const deadline = Date.now() + timeoutMs;
  let scannedPrinted = false;

  logger.info('Waiting for QR code scan...');

  while (Date.now() < deadline) {
    try {
      const status = await pollQRStatus(sessionKey);

      switch (status.status) {
        case 'wait':
          // Still waiting
          break;

        case 'scaned':
          if (!scannedPrinted) {
            console.log('\n👀 已扫码，请在微信中确认登录...');
            scannedPrinted = true;
          }
          break;

        case 'confirmed': {
          if (!status.ilink_bot_id || !status.bot_token) {
            return {
              connected: false,
              message: '登录失败：服务器未返回完整的登录信息',
            };
          }

          logger.info(`Login successful! Account: ${status.ilink_bot_id}`);

          // Save account
          const account: WeChatAccount = {
            accountId: status.ilink_bot_id,
            token: status.bot_token,
            baseUrl: status.baseurl || DEFAULT_BASE_URL,
            userId: status.ilink_user_id || '',
            cdnBaseUrl: CDN_BASE_URL,
          };

          saveAccount(account);

          return {
            connected: true,
            accountId: status.ilink_bot_id,
            botToken: status.bot_token,
            userId: status.ilink_user_id,
            baseUrl: status.baseurl || DEFAULT_BASE_URL,
            message: '✅ 登录成功！',
          };
        }

        case 'expired':
          return {
            connected: false,
            message: '二维码已过期，请重新登录',
          };

        default:
          logger.debug(`Unknown status: ${status.status}`);
      }
    } catch (err) {
      logger.error('Error polling QR status:', err);
      // Continue polling on error
    }

    // Wait before next poll
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  return {
    connected: false,
    message: '登录超时，请重试',
  };
}

/**
 * Perform complete QR login flow
 */
export async function performQrLogin(): Promise<WeChatAccount | null> {
  console.log('\n🔐 启动微信扫码登录...\n');

  const startResult = await startQrLogin();

  if (!startResult.qrcodeUrl) {
    console.error('❌ 获取二维码失败:', startResult.message);
    return null;
  }

  // Display QR code
  console.log('请使用微信扫描以下二维码:\n');
  try {
    const qrcode = await import('qrcode-terminal');
    qrcode.default.generate(startResult.qrcodeUrl, { small: true });
    console.log('\n如果二维码未能显示，请访问:', startResult.qrcodeUrl);
  } catch {
    console.log('二维码链接:', startResult.qrcodeUrl);
  }

  console.log('\n⏳ 等待扫码...\n');

  const loginResult = await waitForQrLogin(startResult.sessionKey);

  if (loginResult.connected && loginResult.accountId) {
    console.log('\n' + loginResult.message);

    return {
      accountId: loginResult.accountId,
      token: loginResult.botToken!,
      baseUrl: loginResult.baseUrl!,
      userId: loginResult.userId || '',
      cdnBaseUrl: CDN_BASE_URL,
    };
  }

  console.error('\n❌ 登录失败:', loginResult.message);
  return null;
}

/**
 * Load or create account
 */
export async function loadOrCreateAccount(): Promise<WeChatAccount | null> {
  // Try to load existing account
  const existingAccount = getFirstAccount();
  if (existingAccount) {
    logger.info(`Using existing account: ${existingAccount.accountId}`);
    return existingAccount;
  }

  // Perform QR login
  return performQrLogin();
}
