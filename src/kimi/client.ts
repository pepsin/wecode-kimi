import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import WebSocket from 'ws';

// Kimi Web API Client
// Uses WebSocket to connect to kimi-web server

const baseUrl = config.kimi.webUrl;
const wsBaseUrl = baseUrl.replace(/^http/, 'ws');

interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

interface Session {
  session_id: string;
  title: string;
  work_dir: string;
  is_running?: boolean;
  status?: {
    state: string;
  };
}

// Map to store userId -> session mapping
const userSessions = new Map<string, { sessionId: string; workDir: string }>();

/**
 * Check if kimi-web server is available
 */
export async function checkHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/api/config`);
    return response.ok;
  } catch (error) {
    logger.error('Kimi web health check failed:', error);
    return false;
  }
}

/**
 * Create a new session
 */
async function createSession(workDir?: string): Promise<Session | null> {
  try {
    const response = await fetch(`${baseUrl}/api/sessions/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(workDir ? { work_dir: workDir } : {}),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Unknown error');
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    return (await response.json()) as Session;
  } catch (error) {
    logger.error('Failed to create session:', error);
    return null;
  }
}

/**
 * Get session info
 */
async function getSession(sessionId: string): Promise<Session | null> {
  try {
    const response = await fetch(`${baseUrl}/api/sessions/${sessionId}`);
    if (!response.ok) return null;
    return (await response.json()) as Session;
  } catch (error) {
    return null;
  }
}

/**
 * Get or create a session for the user
 */
async function getOrCreateSession(userId: string): Promise<{ sessionId: string; workDir: string }> {
  const existing = userSessions.get(userId);
  
  // Check if existing session is still valid and idle
  if (existing) {
    const session = await getSession(existing.sessionId);
    if (session && session.status?.state === 'idle') {
      return existing;
    }
    logger.debug(`Session ${existing.sessionId} is not idle, creating new one`);
  }

  // Create new session
  const session = await createSession(process.cwd());
  if (!session) {
    throw new Error('Failed to create session');
  }

  const sessionInfo = { sessionId: session.session_id, workDir: session.work_dir };
  userSessions.set(userId, sessionInfo);
  logger.debug(`Created new session for user ${userId}: ${session.session_id}`);
  return sessionInfo;
}

/**
 * Send a chat message via WebSocket and stream the response
 */
export async function* chatStream(
  userId: string,
  messages: ChatMessage[],
  signal?: AbortSignal
): AsyncGenerator<string, void, unknown> {
  const { sessionId } = await getOrCreateSession(userId);
  const wsUrl = `${wsBaseUrl}/api/sessions/${sessionId}/stream`;
  
  const lastMessage = messages[messages.length - 1];
  if (!lastMessage || lastMessage.role !== 'user') {
    throw new Error('No user message to send');
  }

  logger.debug(`Connecting to WebSocket: ${wsUrl}`);

  const ws = new WebSocket(wsUrl);
  const chunks: string[] = [];
  let resolveFinished: () => void;
  let rejectFinished: (err: Error) => void;
  const finished = new Promise<void>((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });

  let collectingResponse = false;
  let turnEnded = false;

  ws.on('open', () => {
    logger.debug('WebSocket connected');
  });

  ws.on('message', (data: WebSocket.Data) => {
    try {
      const msg = JSON.parse(data.toString());
      
      if (msg.method === 'history_complete') {
        // History replay done, now send our prompt
        ws.send(JSON.stringify({
          jsonrpc: '2.0',
          id: `${Date.now()}`,
          method: 'prompt',
          params: { user_input: lastMessage.content }
        }));
        collectingResponse = true;
        logger.debug('History complete, sent prompt');
      } else if (msg.method === 'event') {
        const payload = msg.params;
        // Only collect text after we've sent our prompt
        if (collectingResponse) {
          if (payload.type === 'ContentPart' && payload.payload?.type === 'text') {
            chunks.push(payload.payload.text);
            logger.debug(`Received text: ${payload.payload.text.slice(0, 30)}`);
          } else if (payload.type === 'TurnEnd') {
            turnEnded = true;
            logger.debug('Turn ended, closing WebSocket');
            ws.close();
          }
        }
      } else if (msg.method === 'request') {
        // Handle approval requests - auto-approve for now
        const { id, payload } = msg.params;
        if (payload.type === 'ApprovalRequest') {
          ws.send(JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: { response: 'approve' }
          }));
          logger.debug('Auto-approved request');
        }
      }
    } catch (e) {
      logger.debug(`WebSocket message parse error: ${e}`);
    }
  });

  ws.on('error', (err) => {
    logger.error('WebSocket error:', err);
    rejectFinished(err);
  });

  ws.on('close', () => {
    logger.debug('WebSocket closed');
    resolveFinished();
  });

  // Timeout after 60 seconds
  const timeout = setTimeout(() => {
    if (!turnEnded) {
      ws.close();
      rejectFinished(new Error('Request timeout'));
    }
  }, 60000);

  // Handle abort
  signal?.addEventListener('abort', () => {
    clearTimeout(timeout);
    ws.close();
    rejectFinished(new Error('Aborted'));
  });

  // Wait for completion
  try {
    await finished;
  } finally {
    clearTimeout(timeout);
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
    chunks.push(chunk);
  }
  return chunks.join('');
}

/**
 * Get current working directory/project info
 */
export async function getCurrentProject(): Promise<{ path: string; name: string } | null> {
  try {
    const response = await fetch(`${baseUrl}/api/sessions/?limit=1`);
    if (!response.ok) return null;
    
    const sessions = (await response.json()) as Session[];
    if (sessions.length > 0) {
      const path = sessions[0].work_dir;
      const name = path.split('/').pop() || path;
      return { path, name };
    }
    return null;
  } catch (error) {
    logger.error('Failed to get current project:', error);
    return null;
  }
}

/**
 * List available projects
 */
export async function listProjects(): Promise<Array<{ path: string; name: string }>> {
  try {
    const response = await fetch(`${baseUrl}/api/sessions/?limit=100`);
    if (!response.ok) return [];

    const sessions = (await response.json()) as Session[];
    const workDirs = new Map<string, string>();
    
    for (const session of sessions) {
      if (!workDirs.has(session.work_dir)) {
        const name = session.work_dir.split('/').pop() || session.work_dir;
        workDirs.set(session.work_dir, name);
      }
    }
    
    return Array.from(workDirs.entries()).map(([path, name]) => ({ path, name }));
  } catch (error) {
    logger.error('Failed to list projects:', error);
    return [];
  }
}

/**
 * Switch to a different project
 */
export async function switchProject(userId: string, projectPath: string): Promise<boolean> {
  try {
    // Create new session with the specified work directory
    const session = await createSession(projectPath);
    if (!session) return false;

    userSessions.set(userId, { sessionId: session.session_id, workDir: session.work_dir });
    return true;
  } catch (error) {
    logger.error('Failed to switch project:', error);
    return false;
  }
}

/**
 * Start a new conversation
 */
export async function startNewConversation(userId: string): Promise<void> {
  userSessions.delete(userId);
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
