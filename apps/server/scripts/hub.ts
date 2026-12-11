// Pairs this computer with a hub, the Modelboard instance whose board shows it:
//   pnpm --filter @modelboard/server run hub connect <hub address> <code> [name]
//   pnpm --filter @modelboard/server run hub status
//   pnpm --filter @modelboard/server run hub disconnect
// The code comes from the hub (Settings → Machines). The running server picks up a change
// within a few seconds. Once paired, the hub can run commands on this computer.
import { hostname } from 'node:os';
import { PairingCode } from '@modelboard/shared';
import { hubLinkPath } from '../src/config.ts';
import {
  pairWithHub,
  readHubLinkFile,
  removeHubLinkFile,
  writeHubLinkFile,
} from '../src/machines/hub-link-file.ts';

const USAGE = `Usage:
  hub connect <hub address> <code> [name]
  hub status
  hub disconnect`;

const path = hubLinkPath(process.env);
const [command, ...args] = process.argv.slice(2).filter((a) => a !== '--');

const run = async (): Promise<number> => {
  switch (command) {
    case 'connect': {
      const [url, rawCode, ...nameWords] = args;
      if (url === undefined || rawCode === undefined) break;
      const code = PairingCode.safeParse(rawCode);
      if (!code.success) {
        console.error('That is not a pairing code.');
        return 1;
      }
      const name = (nameWords.join(' ').trim() || hostname()).slice(0, 100);
      const paired = await pairWithHub(url, code.data, name);
      await writeHubLinkFile(path, {
        hubUrl: paired.hubUrl,
        machineId: paired.machineId,
        name,
        credential: paired.credential,
      });
      console.log(`Paired with ${paired.hubUrl} as "${name}".`);
      return 0;
    }
    case 'status': {
      const file = await readHubLinkFile(path);
      if (file) {
        const { hubUrl, name, machineId } = file.record;
        console.log(`Paired with ${hubUrl} as "${name}" (${machineId}).`);
      } else {
        console.log('Not paired with a hub.');
      }
      return 0;
    }
    case 'disconnect':
      await removeHubLinkFile(path);
      console.log('Disconnected.');
      return 0;
  }
  console.error(USAGE);
  return 2;
};

run()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
