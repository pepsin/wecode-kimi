import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { createSession, listSessions, type Session } from '@moonshot-ai/kimi-agent-sdk';
import path from 'path';
import os from 'os';

// Kimi Agent SDK Client
// Direct integration without needing kimi web

interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

// Map to store userId -> session mapping
const userSessions = new Map<string, Session>();

function expandPath(inputPath: string): string {
  if (inputPath.startsWith('~/')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

/**
 * Check if Kimi CLI is available (SDK will handle the actual check)
 */
export async function checkHealth(): Promise<boolean> {
  try {
    // Try to list sessions as a health check
    await listSessions(process.cwd());
    return true;
  } catch (error) {
    logger.error('Kimi CLI health check failed:', error);
    return false;
  }
}

/**
 * Get or create a session for the user
 */
async function getOrCreateSession(userId: string, workDir?: string): Promise<Session> {
  const existing = userSessions.get(userId);
  
  if (existing && existing.state !== 'closed') {
    logger.debug(`Reusing existing session for user ${userId}`);
    return existing;
  }

  // Create new session
  const session = createSession({
    workDir: workDir || process.cwd(),
    thinking: config.kimi.thinking,
    yoloMode: config.kimi.yoloMode,
  });

  // Set properties (model will be undefined to use CLI default)
  session.thinking = config.kimi.thinking;
  session.yoloMode = config.kimi.yoloMode;

  userSessions.set(userId, session);
  logger.debug(`Created new session for user ${userId}`);
  return session;
}

export interface ChatChunk {
  type: 'text' | 'think' | 'tool';
  content: string;
}

/**
 * Send a chat message via SDK and stream the response
 */
export async function* chatStream(
  userId: string,
  messages: ChatMessage[],
  signal?: AbortSignal
): AsyncGenerator<ChatChunk, void, unknown> {
  const session = await getOrCreateSession(userId);
  
  const lastMessage = messages[messages.length - 1];
  if (!lastMessage || lastMessage.role !== 'user') {
    throw new Error('No user message to send');
  }

  logger.debug(`Sending prompt via SDK for user ${userId}: ${lastMessage.content.slice(0, 50)}...`);

  const turn = session.prompt(lastMessage.content);
  const chunks: ChatChunk[] = [];
  let turnEnded = false;

  // Set up abort handling
  const abortHandler = () => {
    turn.interrupt().catch(() => {});
  };
  signal?.addEventListener('abort', abortHandler);

  try {
    // Collect all chunks first
    for await (const event of turn) {
      if (signal?.aborted) {
        throw new Error('Aborted');
      }

      if (event.type === 'ContentPart') {
        const payload = event.payload;
        if (payload.type === 'text') {
          logger.debug(`Received text: ${payload.text.slice(0, 30)}...`);
          chunks.push({ type: 'text', content: payload.text });
        } else if (payload.type === 'think') {
          logger.debug(`Received thinking: ${payload.think.slice(0, 30)}...`);
          chunks.push({ type: 'think', content: payload.think });
        }
      } else if (event.type === 'ToolCall') {
        logger.debug(`Received tool call: ${event.payload.function.name}`);
        chunks.push({ type: 'tool', content: `[Tool: ${event.payload.function.name}]` });
      } else if (event.type === 'TurnEnd') {
        turnEnded = true;
        logger.debug('Turn ended');
        break;
      }
    }

    // Check timeout
    const timeoutMs = config.kimi.requestTimeoutMs;
    if (!turnEnded) {
      const startTime = Date.now();
      while (!turnEnded && Date.now() - startTime < timeoutMs) {
        await new Promise(r => setTimeout(r, 100));
      }
      if (!turnEnded) {
        throw new Error(`Request timeout after ${timeoutMs}ms`);
      }
    }
  } finally {
    signal?.removeEventListener('abort', abortHandler);
  }

  // Yield all collected chunks
  for (const chunk of chunks) {
    yield chunk;
  }
}

/**
 * Send a simple chat message (non-streaming)
 */
export async function chat(userId: string, messages: ChatMessage[]): Promise<string> {
  const chunks: string[] = [];
  for await (const chunk of chatStream(userId, messages)) {
    chunks.push(chunk.content);
  }
  return chunks.join('');
}

/**
 * Get current working directory/project info for a user
 */
export async function getCurrentProject(userId: string): Promise<{ path: string; name: string } | null> {
  try {
    // First check user's active session
    const userSession = userSessions.get(userId);
    if (userSession && userSession.state !== 'closed') {
      const sessionPath = userSession.workDir || process.cwd();
      const name = sessionPath.split('/').pop() || sessionPath;
      return { path: sessionPath, name };
    }
    
    // Fallback to listing sessions
    const sessions = await listSessions(process.cwd());
    if (sessions.length > 0) {
      const sessionPath = sessions[0].workDir || process.cwd();
      const name = sessionPath.split('/').pop() || sessionPath;
      return { path: sessionPath, name };
    }
    return { path: process.cwd(), name: path.basename(process.cwd()) };
  } catch (error) {
    logger.error('Failed to get current project:', error);
    return { path: process.cwd(), name: path.basename(process.cwd()) };
  }
}

/**
 * List available projects from session history
 */
export async function listProjects(): Promise<Array<{ path: string; name: string }>> {
  try {
    const sessions = await listSessions(process.cwd());
    const workDirs = new Map<string, string>();
    
    for (const session of sessions) {
      const workDir = session.workDir || process.cwd();
      if (!workDirs.has(workDir)) {
        const name = workDir.split('/').pop() || workDir;
        workDirs.set(workDir, name);
      }
    }
    
    // If no sessions, return current directory
    if (workDirs.size === 0) {
      const cwd = process.cwd();
      workDirs.set(cwd, path.basename(cwd));
    }
    
    return Array.from(workDirs.entries()).map(([p, name]) => ({ path: p, name }));
  } catch (error) {
    logger.error('Failed to list projects:', error);
    // Return current directory as fallback
    const cwd = process.cwd();
    return [{ path: cwd, name: path.basename(cwd) }];
  }
}

/**
 * Switch to a different project (creates new session with different workDir)
 */
export async function switchProject(userId: string, projectPath: string, _createDir?: boolean): Promise<boolean> {
  try {
    const expandedPath = expandPath(projectPath);
    
    // Close existing session if any
    const existing = userSessions.get(userId);
    if (existing) {
      await existing.close().catch(() => {});
      userSessions.delete(userId);
    }

    // Create new session with the specified work directory
    const session = createSession({
      workDir: expandedPath,
      thinking: config.kimi.thinking,
      yoloMode: config.kimi.yoloMode,
    });

    // Set properties (model will be undefined to use CLI default)
    session.thinking = config.kimi.thinking;
    session.yoloMode = config.kimi.yoloMode;

    userSessions.set(userId, session);
    logger.info(`Switched user ${userId} to project: ${expandedPath}`);
    return true;
  } catch (error) {
    logger.error('Failed to switch project:', error);
    return false;
  }
}

/**
 * Start a new conversation (closes current session)
 */
export async function startNewConversation(userId: string): Promise<void> {
  const existing = userSessions.get(userId);
  if (existing) {
    await existing.close().catch(() => {});
    userSessions.delete(userId);
  }
}

export const kimiClient = {
  checkHealth,
  chatStream,
  chat,
  getCurrentProject,
  listProjects,
  switchProject,
  startNewConversation,
};

export default kimiClient;
