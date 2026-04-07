import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../utils/logger.js';
import type { WeChatAccount } from './types.js';
import { UploadMediaType, API_ENDPOINTS } from './protocol-types.js';

/** Maximum retry attempts for CDN upload. */
const UPLOAD_MAX_RETRIES = 3;

/**
 * Information about an uploaded file
 */
export interface UploadedFileInfo {
  filekey: string;
  downloadEncryptedQueryParam: string;
  aeskey: string;
  fileSize: number;
  fileSizeCiphertext: number;
}

/**
 * Calculate AES-128-ECB padded size (PKCS7 padding to 16-byte boundary)
 * Matches openclaw-weixin implementation
 */
function aesEcbPaddedSize(plaintextSize: number): number {
  return Math.ceil((plaintextSize + 1) / 16) * 16;
}

/**
 * Encrypt buffer with AES-128-ECB (PKCS7 padding is default)
 * Matches openclaw-weixin implementation exactly
 */
function encryptAesEcb(plaintext: Buffer, key: Buffer): Buffer {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  return Buffer.concat([cipher.update(plaintext), cipher.final()]);
}

/**
 * Build base info for API requests
 */
function buildBaseInfo(): { channel_version: string } {
  return { channel_version: '1.0.0' };
}

/**
 * Build headers
 */
function buildHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    Authorization: `Bearer ${token}`,
  };
}

/**
 * Get upload URL from API
 */
async function getUploadUrl(
  baseUrl: string,
  token: string,
  params: {
    filekey: string;
    media_type: number;
    to_user_id: string;
    rawsize: number;
    rawfilemd5: string;
    filesize: number;
    aeskey: string;
    no_need_thumb?: boolean;
  }
): Promise<{ upload_param?: string; upload_full_url?: string }> {
  const url = new URL(API_ENDPOINTS.getUploadUrl, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
  const body = JSON.stringify({ ...params, base_info: buildBaseInfo() });

  logger.debug(`POST ${url.toString()}`);
  logger.debug(`Request body: ${body}`);

  const response = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      ...buildHeaders(token),
      'Content-Length': String(Buffer.byteLength(body, 'utf-8')),
    },
    body,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status}: ${text}`);
  }

  const result = await response.json();
  logger.debug(`getUploadUrl response: ${JSON.stringify(result)}`);
  return result as { upload_param?: string; upload_full_url?: string };
}

/**
 * Build a CDN upload URL from upload_param and filekey.
 */
function buildCdnUploadUrl(params: {
  cdnBaseUrl: string;
  uploadParam: string;
  filekey: string;
}): string {
  return `${params.cdnBaseUrl}/upload?encrypted_query_param=${encodeURIComponent(params.uploadParam)}&filekey=${encodeURIComponent(params.filekey)}`;
}

/**
 * Upload encrypted buffer to CDN using POST with retry logic.
 * Returns the download encrypted_query_param from the CDN response header.
 * Retries up to UPLOAD_MAX_RETRIES times on server errors; client errors (4xx) abort immediately.
 */
async function uploadBufferToCdn(params: {
  buf: Buffer;
  uploadFullUrl?: string;
  uploadParam?: string;
  filekey: string;
  cdnBaseUrl: string;
  aeskey: Buffer;
  label: string;
}): Promise<{ downloadParam: string }> {
  const { buf, uploadFullUrl, uploadParam, filekey, cdnBaseUrl, aeskey, label } = params;
  const ciphertext = encryptAesEcb(buf, aeskey);

  // Determine CDN URL
  let cdnUrl: string;
  if (uploadFullUrl?.trim()) {
    cdnUrl = uploadFullUrl.trim();
  } else if (uploadParam) {
    cdnUrl = buildCdnUploadUrl({ cdnBaseUrl, uploadParam, filekey });
  } else {
    throw new Error(`${label}: CDN upload URL missing (need upload_full_url or upload_param)`);
  }

  logger.debug(
    `${label}: CDN POST url=${cdnUrl.substring(0, 80)}... ciphertextSize=${ciphertext.length}`
  );

  let downloadParam: string | undefined;
  let lastError: unknown;

  for (let attempt = 1; attempt <= UPLOAD_MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(cdnUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(ciphertext),
      });

      // Client errors (4xx) abort immediately
      if (res.status >= 400 && res.status < 500) {
        const errMsg = res.headers.get('x-error-message') ?? (await res.text());
        logger.error(
          `${label}: CDN client error attempt=${attempt} status=${res.status} errMsg=${errMsg}`
        );
        throw new Error(`CDN upload client error ${res.status}: ${errMsg}`);
      }

      // Server errors trigger retry
      if (res.status !== 200) {
        const errMsg = res.headers.get('x-error-message') ?? `status ${res.status}`;
        logger.error(
          `${label}: CDN server error attempt=${attempt} status=${res.status} errMsg=${errMsg}`
        );
        throw new Error(`CDN upload server error: ${errMsg}`);
      }

      // Success - get download param from header
      downloadParam = res.headers.get('x-encrypted-param') ?? undefined;
      if (!downloadParam) {
        logger.error(`${label}: CDN response missing x-encrypted-param header attempt=${attempt}`);
        throw new Error('CDN upload response missing x-encrypted-param header');
      }

      logger.debug(`${label}: CDN upload success attempt=${attempt}`);
      break;
    } catch (err) {
      lastError = err;
      // Don't retry on client errors
      if (err instanceof Error && err.message.includes('client error')) {
        throw err;
      }
      if (attempt < UPLOAD_MAX_RETRIES) {
        logger.warn(`${label}: attempt ${attempt} failed, retrying... err=${String(err)}`);
      } else {
        logger.error(`${label}: all ${UPLOAD_MAX_RETRIES} attempts failed err=${String(err)}`);
      }
    }
  }

  if (!downloadParam) {
    throw lastError instanceof Error
      ? lastError
      : new Error(`CDN upload failed after ${UPLOAD_MAX_RETRIES} attempts`);
  }

  return { downloadParam };
}

/**
 * Common upload pipeline: read file → hash → gen aeskey → getUploadUrl → uploadBufferToCdn → return info.
 */
async function uploadMediaToCdn(params: {
  filePath: string;
  toUserId: string;
  account: WeChatAccount;
  mediaType: 'image' | 'video' | 'file';
  label: string;
}): Promise<UploadedFileInfo> {
  const { filePath, toUserId, account, mediaType, label } = params;

  // Read file
  const plaintext = await fs.readFile(filePath);
  const rawsize = plaintext.length;
  const rawfilemd5 = crypto.createHash('md5').update(plaintext).digest('hex');
  const filesize = aesEcbPaddedSize(rawsize);

  // Generate encryption key and filekey
  const filekey = crypto.randomBytes(16).toString('hex');
  const aeskey = crypto.randomBytes(16);

  logger.debug(
    `${label}: file=${filePath} rawsize=${rawsize} filesize=${filesize} md5=${rawfilemd5} filekey=${filekey}`
  );

  // Map media type to API constant
  const mediaTypeMap = {
    image: UploadMediaType.IMAGE,
    video: UploadMediaType.VIDEO,
    file: UploadMediaType.FILE,
  };

  // Get upload URL from API
  const uploadUrlResp = await getUploadUrl(account.baseUrl, account.token, {
    filekey,
    media_type: mediaTypeMap[mediaType],
    to_user_id: toUserId,
    rawsize,
    rawfilemd5,
    filesize,
    no_need_thumb: true,
    aeskey: aeskey.toString('hex'),
  });

  const uploadFullUrl = uploadUrlResp.upload_full_url?.trim();
  const uploadParam = uploadUrlResp.upload_param;

  if (!uploadFullUrl && !uploadParam) {
    logger.error(
      `${label}: getUploadUrl returned no upload URL (need upload_full_url or upload_param), resp=${JSON.stringify(uploadUrlResp)}`
    );
    throw new Error(`${label}: getUploadUrl returned no upload URL`);
  }

  // Upload to CDN with retry logic
  const { downloadParam: downloadEncryptedQueryParam } = await uploadBufferToCdn({
    buf: plaintext,
    uploadFullUrl: uploadFullUrl || undefined,
    uploadParam: uploadParam ?? undefined,
    filekey,
    cdnBaseUrl: account.cdnBaseUrl,
    aeskey,
    label: `${label}[orig filekey=${filekey}]`,
  });

  return {
    filekey,
    downloadEncryptedQueryParam,
    aeskey: aeskey.toString('hex'),
    fileSize: rawsize,
    fileSizeCiphertext: filesize,
  };
}

/**
 * Upload a local image file to the WeChat CDN with AES-128-ECB encryption.
 */
export async function uploadImageToCdn(params: {
  filePath: string;
  toUserId: string;
  account: WeChatAccount;
}): Promise<UploadedFileInfo> {
  return uploadMediaToCdn({
    ...params,
    mediaType: 'image',
    label: 'uploadImageToCdn',
  });
}

/**
 * Upload a local video file to the WeChat CDN.
 */
export async function uploadVideoToCdn(params: {
  filePath: string;
  toUserId: string;
  account: WeChatAccount;
}): Promise<UploadedFileInfo> {
  return uploadMediaToCdn({
    ...params,
    mediaType: 'video',
    label: 'uploadVideoToCdn',
  });
}

/**
 * Upload a local file attachment (non-image, non-video) to the WeChat CDN.
 * Uses media_type=FILE; no thumbnail required.
 */
export async function uploadFileAttachmentToCdn(params: {
  filePath: string;
  fileName: string;
  toUserId: string;
  account: WeChatAccount;
}): Promise<UploadedFileInfo> {
  return uploadMediaToCdn({
    filePath: params.filePath,
    toUserId: params.toUserId,
    account: params.account,
    mediaType: 'file',
    label: 'uploadFileAttachmentToCdn',
  });
}

/**
 * Upload a file to WeChat CDN (legacy compatibility function)
 * Routes to the appropriate upload function based on media type.
 */
export async function uploadFileToCdn(params: {
  filePath: string;
  toUserId: string;
  account: WeChatAccount;
  mediaType: 'image' | 'video' | 'file';
}): Promise<UploadedFileInfo> {
  const { filePath, toUserId, account, mediaType } = params;

  logger.info(`Uploading ${mediaType} file: ${path.basename(filePath)}`);

  if (mediaType === 'image') {
    return uploadImageToCdn({ filePath, toUserId, account });
  } else if (mediaType === 'video') {
    return uploadVideoToCdn({ filePath, toUserId, account });
  } else {
    const fileName = path.basename(filePath);
    return uploadFileAttachmentToCdn({ filePath, fileName, toUserId, account });
  }
}

/**
 * Get MIME type from file extension
 */
export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.avi': 'video/x-msvideo',
    '.mkv': 'video/x-matroska',
    '.flv': 'video/x-flv',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.txt': 'text/plain',
    '.zip': 'application/zip',
  };
  return mimeTypes[ext] || 'application/octet-stream';
}

/**
 * Detect media type from file path
 */
export function detectMediaTypeFromPath(filePath: string): 'image' | 'video' | 'file' {
  const ext = path.extname(filePath).toLowerCase();
  const imageExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'];
  const videoExts = ['.mp4', '.mov', '.avi', '.mkv', '.flv'];

  if (imageExts.includes(ext)) return 'image';
  if (videoExts.includes(ext)) return 'video';
  return 'file';
}
