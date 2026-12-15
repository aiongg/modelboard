import {
  AesGcmSecretCipher,
  loadSecretKeyFile,
  makeMcpOAuthTokens,
  makeMcpServerUseCases,
  makeSecretUseCases,
  resolveMcpServerSecrets,
} from '@modelboard/core';
import type { BoardEventPublisher, Clock, Repositories } from '@modelboard/core';
import type { Logger } from 'pino';
import { McpProxy, sdkConnect } from './proxy.ts';

/**
 * The host's MCP proxy, or undefined when the master key file cannot be loaded: agents then run
 * without proxied servers, and the reason is logged (never the key).
 */
export const createMcpProxy = async (deps: {
  secretKeyFile: string;
  repos: Repositories;
  clock: Clock;
  boardEvents: BoardEventPublisher;
  logger: Logger;
}): Promise<McpProxy | undefined> => {
  const { repos, clock, boardEvents, logger } = deps;
  let keyRing;
  try {
    keyRing = await loadSecretKeyFile(deps.secretKeyFile);
  } catch (err) {
    logger.warn({ err, path: deps.secretKeyFile }, 'secret key file not loaded: no MCP proxy');
    return undefined;
  }
  const secrets = makeSecretUseCases({ repos, clock, cipher: new AesGcmSecretCipher(keyRing) });
  const servers = makeMcpServerUseCases({ repos, clock, boardEvents });
  return new McpProxy({
    servers: () => servers.list(),
    resolve: (server, projectId) =>
      resolveMcpServerSecrets(server, projectId, (...a) => secrets.reveal(...a)),
    connect: sdkConnect(),
    setStatus: (status) => servers.setStatus(status),
    oauthTokens: makeMcpOAuthTokens({ repos, secrets, clock }),
    logger,
    now: () => clock.now(),
  });
};
