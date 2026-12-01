import { describe, expect, it } from 'vitest';
import { HttpError } from './errors';
import { QuestkeeperClient } from './questkeeper';

type Call = { url: string; init: RequestInit };

function clientWith(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const call = { url, init };
    calls.push(call);
    return respond(call);
  }) as unknown as typeof fetch;
  return { client: new QuestkeeperClient('http://qk.test/api', fetchImpl), calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const headers = (c: Call) => c.init.headers as Record<string, string>;
const rejection = async (p: Promise<unknown>) => (await p.then(() => null, (e: unknown) => e)) as HttpError;

describe('agentToken', () => {
  it('posts the DM cookie and the turn id, and returns the token', async () => {
    const { client, calls } = clientWith(() => json({ token: 'agent-tok', expiresInSeconds: 300 }));
    expect(await client.agentToken('cookie-tok', 'camp 1', 'turn-1')).toBe('agent-tok');
    expect(calls[0].url).toBe('http://qk.test/api/campaigns/camp%201/agent-token');
    expect(calls[0].init.method).toBe('POST');
    expect(headers(calls[0]).Cookie).toBe('qk_session=cookie-tok');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ turnId: 'turn-1' });
  });

  it('says Questkeeper needs updating on a 404 without a campaign message, and reports an expired session on a 401', async () => {
    const missing = clientWith(() => json({}, 404));
    const e404 = await rejection(missing.client.agentToken('t', 'c', 'x'));
    expect(e404).toMatchObject({ status: 502, message: expect.stringMatching(/needs updating/i) });
    const expired = clientWith(() => json({}, 401));
    expect(await rejection(expired.client.agentToken('t', 'c', 'x'))).toMatchObject({ status: 401, message: expect.stringMatching(/expired/i) });
  });

  it('does not call a deleted or missing campaign an outdated Questkeeper', async () => {
    const { client } = clientWith(() => json({ error: 'Campaign not found' }, 404));
    expect(await rejection(client.agentToken('t', 'c', 'x'))).toMatchObject({ status: 404, message: 'That campaign is not available' });
  });

  it('asks the DM to wait a minute when Questkeeper rate limits', async () => {
    const { client } = clientWith(() => json({}, 429));
    expect(await rejection(client.agentToken('t', 'c', 'x'))).toMatchObject({ status: 429, message: expect.stringMatching(/try again in a minute/i) });
    expect(await rejection(client.endSession('t', 's'))).toMatchObject({ status: 429, message: expect.stringMatching(/try again in a minute/i) });
  });

  it('does not accept a response without a token', async () => {
    const { client } = clientWith(() => json({ nope: true }));
    expect(await rejection(client.agentToken('t', 'c', 'x'))).toMatchObject({ status: 502 });
  });
});

describe('agent route calls', () => {
  it('patches a character with a bearer token, not the cookie', async () => {
    const { client, calls } = clientWith(() => json({}));
    await client.patchCharacter('agent-tok', 'pc 1', { id: 'a1', conditions: ['prone'] });
    expect(calls[0].url).toBe('http://qk.test/api/agent/v1/characters/pc%201');
    expect(calls[0].init.method).toBe('PATCH');
    expect(headers(calls[0]).Authorization).toBe('Bearer agent-tok');
    expect(headers(calls[0]).Cookie).toBeUndefined();
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ id: 'a1', conditions: ['prone'] });
  });

  it('uses the session routes', async () => {
    const { client, calls } = clientWith(() => json({}));
    await client.createSession('t', { id: 's1', title: 'Start' });
    await client.patchSession('t', 's 1', { id: 'a1', note: 'x' });
    await client.endSession('t', 's 1');
    expect(calls.map((c) => [c.init.method, c.url.replace('http://qk.test/api', '')])).toEqual([
      ['POST', '/agent/v1/sessions'],
      ['PATCH', '/agent/v1/sessions/s%201'],
      ['POST', '/agent/v1/sessions/s%201/end'],
    ]);
    expect(calls.every((c) => headers(c).Authorization === 'Bearer t')).toBe(true);
  });

  it('refuses redirects', async () => {
    const { client, calls } = clientWith(() => json({}));
    await client.endSession('t', 's1');
    expect(calls[0].init.redirect).toBe('error');
  });

  it('passes a 400 message through and maps 403, 404 and 409', async () => {
    const bad = clientWith(() => json({ error: 'Unknown stat: ghost' }, 400));
    expect(await rejection(bad.client.patchCharacter('t', 'c', {}))).toMatchObject({ status: 400, message: 'Unknown stat: ghost' });
    for (const status of [403, 404]) {
      const c = clientWith(() => json({}, status));
      expect(await rejection(c.client.endSession('t', 's'))).toMatchObject({ status: 404, message: 'That record is not available' });
    }
    const conflict = clientWith(() => json({}, 409));
    expect(await rejection(conflict.client.endSession('t', 's'))).toMatchObject({ status: 409, message: 'The campaign changed, please try again' });
  });

  it('reports an expired token and an unreachable Questkeeper', async () => {
    const expired = clientWith(() => json({}, 401));
    expect(await rejection(expired.client.endSession('t', 's'))).toMatchObject({ status: 401 });
    const down = clientWith(() => {
      throw new Error('boom');
    });
    expect(await rejection(down.client.endSession('t', 's'))).toMatchObject({ status: 502, message: 'Could not reach Questkeeper' });
  });

  it('turns any other failure into a generic 502 without leaking the body', async () => {
    const { client } = clientWith(() => new Response('secret internals', { status: 500 }));
    const err = await rejection(client.endSession('t', 's'));
    expect(err.status).toBe(502);
    expect(err.message).not.toContain('secret');
  });
});
