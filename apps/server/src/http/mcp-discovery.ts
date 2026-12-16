const PROBE_TIMEOUT_MS = 5000;

/** What is wrong with a server's sign-in discovery, in words that fit "its discovery …". */
export interface DiscoveryProblem {
  /** The well-known path that was probed, e.g. `/.well-known/oauth-protected-resource`. */
  path: string;
  /** e.g. `redirects to a login page (team.example.com)`. */
  what: string;
}

const PROTECTED_RESOURCE = '/.well-known/oauth-protected-resource';
const AUTHORIZATION_SERVER = '/.well-known/oauth-authorization-server';

/**
 * Checks the server's public sign-in discovery after a sign-in failed. A server behind a login
 * proxy answers these paths with a redirect to another host, an HTML page, or 401/403, so the SDK
 * finds no authorization server and registration then fails with a message about the symptom. A
 * 404 is a plain "no discovery" and is not reported. Returns undefined when nothing looks like a
 * login wall. Redirects are inspected, never followed.
 */
export const diagnoseDiscovery = async (
  serverUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<DiscoveryProblem | undefined> => {
  const server = new URL(serverUrl);
  const pathname = server.pathname.replace(/\/+$/, '');
  const probes: [path: string, url: string][] = [
    ...(pathname === ''
      ? []
      : ([[PROTECTED_RESOURCE, `${PROTECTED_RESOURCE}${pathname}`]] as [string, string][])),
    [PROTECTED_RESOURCE, PROTECTED_RESOURCE],
    [AUTHORIZATION_SERVER, AUTHORIZATION_SERVER],
  ];
  for (const [path, probed] of probes) {
    const problem = await probe(fetchFn, new URL(probed, server.origin), server.host);
    if (problem) return { path, what: problem };
  }
  return undefined;
};

const probe = async (
  fetchFn: typeof fetch,
  url: URL,
  serverHost: string,
): Promise<string | undefined> => {
  let response: Response;
  try {
    response = await fetchFn(url, {
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch {
    return undefined;
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    if (!location) return undefined;
    let target: URL;
    try {
      target = new URL(location, url);
    } catch {
      return undefined;
    }
    return target.host === serverHost
      ? undefined
      : `redirects to a login page (${target.hostname})`;
  }
  if (response.status === 401 || response.status === 403) {
    return `is refused with HTTP ${response.status}`;
  }
  if (response.ok && (response.headers.get('content-type') ?? '').includes('text/html')) {
    return 'returns a web page instead of metadata';
  }
  return undefined;
};

/** The sentence the owner reads; it says what the server lacks and what to do instead. */
export const discoveryMessage = (problem: DiscoveryProblem): string =>
  `This server doesn't offer sign-in that Modelboard can use: its sign-in discovery (${problem.path}) ${problem.what}. Use an API key if the server supports one, or ask its owner to make discovery public.`;
