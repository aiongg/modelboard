import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

interface Grant {
  clientId: string;
  redirectUri: string;
  challenge: string;
  resource: string | null;
}

/** What a test can see and steer of the fake servers. */
export interface FakeOAuth {
  /** `http://127.0.0.1:<port>`: the authorization server. */
  issuer: string;
  /** The MCP endpoint, a protected resource of `issuer`. */
  mcpUrl: string;
  registrations: number;
  /** Every access and refresh token issued. */
  issued: string[];
  /** Token requests by grant type, with the resource indicator each carried. */
  tokenRequests: { grantType: string; resource: string | null }[];
  /** Makes every issued access token invalid, so the next MCP request gets a 401. */
  expireAccessTokens: () => void;
  /** Refreshes answer `invalid_grant`. */
  refuseRefresh: boolean;
  /** Mints a client and tokens without the browser steps, as a finished sign-in. */
  grant: () => {
    client: { client_id: string; issuer: string };
    tokens: { access_token: string; token_type: string; refresh_token: string; expires_in: number };
  };
  close: () => Promise<void>;
}

const token = (): string => randomBytes(16).toString('base64url');

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
};

/**
 * An OAuth 2.1 authorization server (discovery, dynamic registration, PKCE, rotating refresh
 * tokens) and the MCP server it protects, with one `greet` tool, on 127.0.0.1.
 */
export const startFakeOAuth = async (): Promise<FakeOAuth> => {
  const codes = new Map<string, Grant>();
  const access = new Set<string>();
  const refresh = new Map<string, string>(); // refresh token → client id
  let issuer = '';

  const issue = (clientId: string) => {
    const pair = {
      access_token: token(),
      token_type: 'Bearer',
      refresh_token: token(),
      expires_in: 3600,
    };
    access.add(pair.access_token);
    fake.issued.push(pair.access_token, pair.refresh_token);
    refresh.set(pair.refresh_token, clientId);
    return pair;
  };

  const fake: FakeOAuth = {
    issuer: '',
    mcpUrl: '',
    registrations: 0,
    issued: [],
    tokenRequests: [],
    expireAccessTokens: () => {
      access.clear();
    },
    refuseRefresh: false,
    grant: () => {
      const clientId = `client-${token()}`;
      return { client: { client_id: clientId, issuer: `${issuer}/` }, tokens: issue(clientId) };
    },
    close: () => Promise.resolve(),
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', issuer);
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      json(res, 200, { resource: fake.mcpUrl, authorization_servers: [issuer] });
    } else if (url.pathname === '/.well-known/oauth-authorization-server') {
      json(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        registration_endpoint: `${issuer}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    } else if (url.pathname === '/register' && req.method === 'POST') {
      fake.registrations += 1;
      const metadata = JSON.parse(await readBody(req)) as Record<string, unknown>;
      json(res, 201, { ...metadata, client_id: `client-${token()}` });
    } else if (url.pathname === '/authorize') {
      const q = url.searchParams;
      const code = token();
      codes.set(code, {
        clientId: q.get('client_id') ?? '',
        redirectUri: q.get('redirect_uri') ?? '',
        challenge: q.get('code_challenge') ?? '',
        resource: q.get('resource'),
      });
      const back = new URL(q.get('redirect_uri') ?? '');
      back.searchParams.set('code', code);
      back.searchParams.set('state', q.get('state') ?? '');
      res.writeHead(302, { location: back.href }).end();
    } else if (url.pathname === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(await readBody(req));
      const grantType = form.get('grant_type') ?? '';
      fake.tokenRequests.push({ grantType, resource: form.get('resource') });
      if (grantType === 'authorization_code') {
        const grant = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        const challenge = createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url');
        const valid =
          grant?.challenge === challenge &&
          grant.redirectUri === form.get('redirect_uri') &&
          grant.clientId === form.get('client_id');
        if (!grant || !valid) {
          json(res, 400, { error: 'invalid_grant' });
          return;
        }
        json(res, 200, issue(grant.clientId));
      } else if (grantType === 'refresh_token') {
        // Slow enough that two clients' refreshes would overlap.
        await new Promise((r) => setTimeout(r, 50));
        const old = form.get('refresh_token') ?? '';
        const clientId = refresh.get(old);
        refresh.delete(old);
        if (fake.refuseRefresh || clientId === undefined) {
          json(res, 400, { error: 'invalid_grant' });
          return;
        }
        json(res, 200, issue(clientId));
      } else {
        json(res, 400, { error: 'unsupported_grant_type' });
      }
    } else if (url.pathname === '/mcp') {
      const bearer = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
      if (!access.has(bearer)) {
        res
          .writeHead(401, {
            'www-authenticate': `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp"`,
          })
          .end();
        return;
      }
      const server = new McpServer({ name: 'fake-oauth', version: '1' });
      server.registerTool(
        'greet',
        { description: 'Greets', inputSchema: { who: z.string() } },
        ({ who }) => ({ content: [{ type: 'text', text: `hello ${who}` }] }),
      );
      // Stateless: no session id generator.
      const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } else {
      res.writeHead(404).end();
    }
  };

  const http = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  fake.issuer = issuer;
  fake.mcpUrl = `${issuer}/mcp`;
  fake.close = () =>
    new Promise((resolve) => {
      http.closeAllConnections();
      http.close(() => {
        resolve();
      });
    });
  return fake;
};
