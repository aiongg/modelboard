// Makes this instance's machine token: `pnpm --filter @modelboard/server run token`.
// Another Modelboard instance lists this one in its machines.json with the token, and reaches
// this api with it. Running it again replaces the token. The owner runs this, not an agent.
import { writeMachineToken } from '../src/auth/machine-token.ts';
import { machineTokenPath } from '../src/config.ts';

try {
  const path = machineTokenPath(process.env);
  await writeMachineToken(path);
  console.log(path);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
