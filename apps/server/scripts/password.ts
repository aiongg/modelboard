// Sets Modelboard's password: `pnpm --filter @modelboard/server password`.
// Prompts twice on a terminal, or reads one line from stdin. Setting a password rotates the
// session secret, which signs out every device. The owner runs this, not an agent.
import { createInterface } from 'node:readline';
import { createAuthRecord, PASSWORD_MIN_LENGTH, writeAuthFile } from '../src/auth/auth-file.ts';
import { authFilePath } from '../src/config.ts';

const hidden = (query: string): Promise<string> =>
  new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // Print the prompt once and swallow the echo of what is typed.
    let asked = false;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {
      if (!asked) process.stdout.write(query);
      asked = true;
    };
    rl.question(query, (answer) => {
      process.stdout.write('\n');
      rl.close();
      resolve(answer);
    });
  });

const readStdin = async (): Promise<string> => {
  let data = '';
  for await (const chunk of process.stdin) data += String(chunk);
  return data.trim();
};

const readPassword = async (): Promise<string> => {
  if (!process.stdin.isTTY) return readStdin();
  const first = await hidden('New password: ');
  const again = await hidden('Repeat password: ');
  if (first !== again) throw new Error("Passwords didn't match");
  return first;
};

try {
  const password = await readPassword();
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
  const path = authFilePath(process.env);
  await writeAuthFile(path, await createAuthRecord(password));
  console.log(`Password saved to ${path}. Every device has to log in again.`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
