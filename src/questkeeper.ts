import { HttpError } from './errors';

export interface QkUser {
  id: string;
  email: string;
}

export interface QkCampaign {
  id: string;
  name: string;
  [key: string]: unknown;
}

export type EntityKind = 'npcs' | 'quests';

type Fetch = typeof fetch;

const RATE_LIMITED = 'Questkeeper is busy, please try again in a minute';

/** Talks to Questkeeper as the signed-in DM, using their own Questkeeper session cookie. */
export class QuestkeeperClient {
  constructor(
    private base: string,
    private fetchImpl: Fetch = fetch,
  ) {}

  private async request(path: string, init: RequestInit & { token?: string; bearer?: string } = {}): Promise<Response> {
    const { token, bearer, ...rest } = init;
    const headers: Record<string, string> = { ...(rest.headers as Record<string, string>) };
    if (token) headers.Cookie = `qk_session=${token}`;
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    if (rest.body) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, { ...rest, headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
    } catch {
      throw new HttpError(502, 'Could not reach Questkeeper');
    }
    return res;
  }

  private async json<T>(res: Response): Promise<T> {
    if (res.status === 401) throw new HttpError(401, 'Your Questkeeper session has expired, please sign in again');
    if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, `Questkeeper error (${res.status})`);
    return (await res.json()) as T;
  }

  async login(email: string, password: string): Promise<{ user: QkUser; token: string }> {
    const res = await this.request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    if (res.status === 400 || res.status === 401) throw new HttpError(401, 'Invalid email or password');
    if (!res.ok) throw new HttpError(502, `Questkeeper error (${res.status})`);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('qk_session='));
    const token = cookie?.slice('qk_session='.length).split(';')[0];
    if (!token) throw new HttpError(502, 'Questkeeper did not start a session');
    return { user: (await res.json()) as QkUser, token };
  }

  async listCampaigns(token: string): Promise<QkCampaign[]> {
    return this.json(await this.request('/campaigns', { token }));
  }

  async getCampaign(token: string, campaignId: string): Promise<QkCampaign> {
    const found = (await this.listCampaigns(token)).find((c) => c.id === campaignId);
    if (!found) throw new HttpError(404, 'Campaign not found');
    return found;
  }

  async saveEntity(token: string, campaignId: string, kind: EntityKind, entity: { id: string }): Promise<void> {
    const res = await this.request(`/campaigns/${encodeURIComponent(campaignId)}/${kind}/${encodeURIComponent(entity.id)}`, {
      method: 'PUT',
      token,
      body: JSON.stringify(entity),
    });
    if (res.status === 400) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new HttpError(400, body.error ?? 'Questkeeper rejected the change');
    }
    await this.json(res);
  }

  /** Asks Questkeeper for a short-lived agent token for one campaign, as the signed-in DM. */
  async agentToken(token: string, campaignId: string, turnId: string): Promise<string> {
    const res = await this.request(`/campaigns/${encodeURIComponent(campaignId)}/agent-token`, {
      method: 'POST',
      token,
      body: JSON.stringify({ turnId }),
    });
    if (res.status === 404) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      // The endpoint itself answers 404 for a missing campaign; any other 404 means Questkeeper is too old.
      if (body.error === 'Campaign not found') throw new HttpError(404, 'That campaign is not available');
      throw new HttpError(502, 'Questkeeper needs updating before the assistant can change characters and sessions');
    }
    if (res.status === 429) throw new HttpError(429, RATE_LIMITED);
    const body = await this.json<{ token?: unknown }>(res);
    if (typeof body.token !== 'string' || !body.token) throw new HttpError(502, 'Questkeeper did not return an agent token');
    return body.token;
  }

  patchCharacter(agentToken: string, characterId: string, body: Record<string, unknown>): Promise<void> {
    return this.agentCall(agentToken, 'PATCH', `/characters/${encodeURIComponent(characterId)}`, body);
  }

  createSession(agentToken: string, body: Record<string, unknown>): Promise<void> {
    return this.agentCall(agentToken, 'POST', '/sessions', body);
  }

  patchSession(agentToken: string, sessionId: string, body: Record<string, unknown>): Promise<void> {
    return this.agentCall(agentToken, 'PATCH', `/sessions/${encodeURIComponent(sessionId)}`, body);
  }

  endSession(agentToken: string, sessionId: string): Promise<void> {
    return this.agentCall(agentToken, 'POST', `/sessions/${encodeURIComponent(sessionId)}/end`, {});
  }

  /** One call to /agent/v1 with a bearer token; Questkeeper's answers become messages the DM can read. */
  private async agentCall(agentToken: string, method: string, path: string, body: Record<string, unknown>): Promise<void> {
    const res = await this.request(`/agent/v1${path}`, { method, bearer: agentToken, body: JSON.stringify(body) });
    if (res.ok) return;
    if (res.status === 400) {
      const detail = (await res.json().catch(() => ({}))) as { error?: string };
      throw new HttpError(400, detail.error ?? 'Questkeeper rejected the change');
    }
    if (res.status === 401) throw new HttpError(401, 'Your Questkeeper session has expired, please sign in again');
    if (res.status === 403 || res.status === 404) throw new HttpError(404, 'That record is not available');
    if (res.status === 409) throw new HttpError(409, 'The campaign changed, please try again');
    if (res.status === 429) throw new HttpError(429, RATE_LIMITED);
    throw new HttpError(502, `Questkeeper error (${res.status})`);
  }
}
