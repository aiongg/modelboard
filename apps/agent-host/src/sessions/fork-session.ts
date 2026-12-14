/**
 * Forks a Claude session file: `fork-session <sessionId> <projectDir> <upToMessageId> <title>`,
 * with CLAUDE_CONFIG_DIR set to the config dir holding the file. Prints `{"sessionId":"…"}`, or
 * `{"unforkable":"…"}` when the session's data cannot be forked. A process of its own because
 * the SDK reads the config dir from the environment.
 */
import { forkSession } from '@anthropic-ai/claude-agent-sdk';
import { classifyForkError, UnforkableSessionError } from './fork-errors.ts';

const [sessionId, dir, upToMessageId, title] = process.argv.slice(2);
if (!sessionId || !dir || !upToMessageId || !title) {
  process.stderr.write('usage: fork-session <sessionId> <projectDir> <upToMessageId> <title>\n');
  process.exit(2);
}
try {
  const result = await forkSession(sessionId, { dir, upToMessageId, title });
  process.stdout.write(JSON.stringify({ sessionId: result.sessionId }));
} catch (err) {
  const classified = classifyForkError(err);
  if (!(classified instanceof UnforkableSessionError)) throw err;
  process.stdout.write(JSON.stringify({ unforkable: classified.message }));
}
