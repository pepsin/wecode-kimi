/**
 * WeChat protocol types adapted from openclaw-weixin
 * These types represent the WeChat/ilink API protocol
 */

/** API endpoint constants */
export const API_ENDPOINTS = {
  sendMessage: '/ilink/bot/sendmessage',
  sendTyping: '/ilink/bot/sendtyping',
  getConfig: '/ilink/bot/getconfig',
  getUpdates: '/ilink/bot/getupdates',
  getUploadUrl: '/ilink/bot/getuploadurl',
} as const;

/** Message type constants */
export const MessageType = {
  NONE: 0,
  USER: 1,
  BOT: 2,
} as const;

export type MessageType = (typeof MessageType)[keyof typeof MessageType];

/** Message item type constants */
export const MessageItemType = {
  NONE: 0,
  TEXT: 1,
  IMAGE: 2,
  VOICE: 3,
  FILE: 4,
  VIDEO: 5,
} as const;

export type MessageItemType = (typeof MessageItemType)[keyof typeof MessageItemType];

/** Upload media type constants */
export const UploadMediaType = {
  IMAGE: 1,
  VIDEO: 2,
  FILE: 3,
  VOICE: 4,
} as const;

export type UploadMediaType = (typeof UploadMediaType)[keyof typeof UploadMediaType];

/** Message state constants */
export const MessageState = {
  NEW: 0,
  GENERATING: 1,
  FINISH: 2,
} as const;

export type MessageState = (typeof MessageState)[keyof typeof MessageState];

/** CDN media reference */
export interface CDNMedia {
  encrypt_query_param?: string;
  aes_key?: string;
  encrypt_type?: number;
  full_url?: string;
}

/** Text message item */
export interface TextItem {
  text?: string;
}

/** Image message item */
export interface ImageItem {
  media?: CDNMedia;
  thumb_media?: CDNMedia;
  aeskey?: string;
  url?: string;
  mid_size?: number;
  thumb_size?: number;
  thumb_height?: number;
  thumb_width?: number;
  hd_size?: number;
}

/** Voice message item */
export interface VoiceItem {
  media?: CDNMedia;
  encode_type?: number;
  bits_per_sample?: number;
  sample_rate?: number;
  playtime?: number;
  text?: string; // Voice-to-text transcription
}

/** File message item */
export interface FileItem {
  media?: CDNMedia;
  file_name?: string;
  md5?: string;
  len?: string;
}

/** Video message item */
export interface VideoItem {
  media?: CDNMedia;
  video_size?: number;
  play_length?: number;
  video_md5?: string;
  thumb_media?: CDNMedia;
  thumb_size?: number;
  thumb_height?: number;
  thumb_width?: number;
}

/** Reference to a quoted/replied message */
export interface RefMessage {
  message_item?: MessageItem;
  title?: string;
}

/** Individual message content item */
export interface MessageItem {
  type?: number;
  create_time_ms?: number;
  update_time_ms?: number;
  is_completed?: boolean;
  msg_id?: string;
  ref_msg?: RefMessage;
  text_item?: TextItem;
  image_item?: ImageItem;
  voice_item?: VoiceItem;
  file_item?: FileItem;
  video_item?: VideoItem;
}

/** Complete WeChat message structure */
export interface WeixinMessage {
  seq?: number;
  message_id?: number;
  from_user_id?: string;
  to_user_id?: string;
  client_id?: string;
  create_time_ms?: number;
  update_time_ms?: number;
  delete_time_ms?: number;
  session_id?: string;
  group_id?: string;
  message_type?: number;
  message_state?: number;
  item_list?: MessageItem[];
  context_token?: string;
}

/** Request for fetching updates (long-polling) */
export interface GetUpdatesReq {
  get_updates_buf?: string;
}

/** Response from getUpdates */
export interface GetUpdatesResp {
  ret?: number;
  errcode?: number;
  errmsg?: string;
  msgs?: WeixinMessage[];
  get_updates_buf?: string;
  longpolling_timeout_ms?: number;
}

/** Request for sending a message */
export interface SendMessageReq {
  msg?: WeixinMessage;
}

/** Response from sendMessage */
export interface SendMessageResp {
  ret?: number;
  errmsg?: string;
}

/** Typing status constants */
export const TypingStatus = {
  TYPING: 1,
  CANCEL: 2,
} as const;

/** Request for sending typing indicator */
export interface SendTypingReq {
  ilink_user_id?: string;
  typing_ticket?: string;
  status?: number;
}

/** Response from sendTyping */
export interface SendTypingResp {
  ret?: number;
  errmsg?: string;
}

/** Config response */
export interface GetConfigResp {
  ret?: number;
  errmsg?: string;
  typing_ticket?: string;
}

/** Upload URL request */
export interface GetUploadUrlReq {
  filekey?: string;
  media_type?: number;
  to_user_id?: string;
  rawsize?: number;
  rawfilemd5?: string;
  filesize?: number;
  thumb_rawsize?: number;
  thumb_rawfilemd5?: string;
  thumb_filesize?: number;
  no_need_thumb?: boolean;
  aeskey?: string;
}

/** Upload URL response */
export interface GetUploadUrlResp {
  upload_param?: string;
  thumb_upload_param?: string;
  upload_full_url?: string;
}
