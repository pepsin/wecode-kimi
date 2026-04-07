/**
 * Mock WeChat Client Test
 * Tests the bot functionality without needing actual WeChat connection
 */

import { kimiClient } from '../kimi/client.js';
import { handleCommand, registerAllCommands } from '../commands/index.js';
import { handleTextMessage } from '../handlers/text.js';
import type { InternalMessage, WeChatClient, WeChatAccount } from '../wechat/types.js';

// Mock WeChat Client
class MockWeChatClient implements WeChatClient {
  public sentMessages: Array<{ to: string; text: string; contextToken?: string }> = [];
  public typingIndicators: Array<{ to: string; status: 'typing' | 'cancel' }> = [];

  readonly account: WeChatAccount = {
    accountId: 'mock-account',
    token: 'mock-token',
    baseUrl: 'http://localhost',
    userId: 'mock-user',
    cdnBaseUrl: 'http://localhost/cdn',
  };

  async sendText(to: string, text: string, contextToken?: string): Promise<void> {
    this.sentMessages.push({ to, text, contextToken });
    console.log(`\n[Bot -> ${to}]:\n${text}\n`);
  }

  async sendMedia(): Promise<void> {}

  async sendTyping(to: string, status: 'typing' | 'cancel'): Promise<void> {
    this.typingIndicators.push({ to, status });
    if (status === 'typing') {
      console.log(`[Bot is typing...]`);
    }
  }

  isAuthenticated(): boolean {
    return true;
  }

  getAccountInfo(): WeChatAccount | null {
    return this.account;
  }

  getMessageCountForUser(userId: string): number {
    return this.sentMessages.filter(m => m.to === userId).length;
  }
}

async function runTests() {
  console.log('========================================');
  console.log('WeCode Kimi Bot - Mock Test Suite');
  console.log('========================================\n');

  registerAllCommands();

  const client = new MockWeChatClient();
  const testUserId = 'test-user-123';
  let messageId = 0;

  function createMessage(text: string): InternalMessage {
    messageId++;
    return {
      id: `msg-${messageId}`,
      from: testUserId,
      text,
      timestamp: Date.now(),
      contextToken: undefined,
    };
  }

  async function waitForResponse(client: MockWeChatClient, startLength: number, timeout = 60000): Promise<void> {
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      if (client.sentMessages.length > startLength) {
        return;
      }
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('Timeout waiting for response');
  }

  // Test 1: Health Check
  console.log('Test 1: Checking Kimi CLI health...');
  const isHealthy = await kimiClient.checkHealth();
  console.log(`   Result: ${isHealthy ? 'OK' : 'Failed'}`);
  if (!isHealthy) {
    console.log('\nKimi CLI not available. Make sure you have Kimi CLI installed.');
    return;
  }

  // Test 2: Status
  console.log('\nTest 2: Testing /status command...');
  await handleCommand(createMessage('/status'), client);
  await new Promise(r => setTimeout(r, 1000));

  // Test 3: Help
  console.log('\nTest 3: Testing /help command...');
  await handleCommand(createMessage('/help'), client);
  await new Promise(r => setTimeout(r, 1000));

  // Test 4: Projects
  console.log('\nTest 4: Testing /projects command...');
  let msgCount = client.sentMessages.length;
  await handleCommand(createMessage('/projects'), client);
  await waitForResponse(client, msgCount, 5000);

  // Test 5: Select project
  console.log('\nTest 5: Testing project selection...');
  const lastMsg = client.sentMessages[client.sentMessages.length - 1]?.text || '';
  if (lastMsg.includes('1.')) {
    console.log('   Selecting project 1...');
    msgCount = client.sentMessages.length;
    await handleTextMessage(createMessage('1'), client);
    await waitForResponse(client, msgCount, 10000);
  } else {
    console.log('   Skipping - no projects');
  }

  // Test 6: Chat
  console.log('\nTest 6: Testing chat...');
  const messagesBeforeChat = client.sentMessages.length;
  msgCount = client.sentMessages.length;
  await handleTextMessage(createMessage('当前文件夹下有什么'), client);
  
  try {
    await waitForResponse(client, msgCount, 60000);
    console.log('   Chat response received');
  } catch (e) {
    console.log('   Chat timed out');
  }

  // Test 7: WeChat 9-reply limit check
  console.log('\nTest 7: Testing WeChat 9-reply limit...');
  const messagesAfterChat = client.sentMessages.length;
  const chatMessages = messagesAfterChat - messagesBeforeChat;
  console.log(`   Messages for this chat: ${chatMessages}`);
  
  // Should be <= 7 (5 intermediate + 1 final + 1 safety)
  if (chatMessages <= 7) {
    console.log('   OK: Within safe limit (<=7)');
  } else if (chatMessages <= 8) {
    console.log('   Warning: At limit (8)');
  } else {
    console.log('   Error: Exceeds limit (>8)');
  }

  // Test 8: New
  console.log('\nTest 8: Testing /new command...');
  await handleCommand(createMessage('/new'), client);
  await new Promise(r => setTimeout(r, 500));

  // Test 9: Open
  console.log('\nTest 9: Testing /open command...');
  await handleCommand(createMessage(`/open ${process.cwd()}`), client);
  await new Promise(r => setTimeout(r, 1000));

  // Summary
  console.log('\n========================================');
  console.log('Test Summary');
  console.log('========================================');
  console.log(`Total messages: ${client.sentMessages.length}`);
  console.log(`Typing indicators: ${client.typingIndicators.length}`);
  console.log(`Messages to user: ${client.getMessageCountForUser(testUserId)}`);
  console.log('\nAll tests completed!');
  console.log('\nTo run the bot: npm start');
}

runTests().catch(error => {
  console.error('Test failed:', error);
  process.exit(1);
});
