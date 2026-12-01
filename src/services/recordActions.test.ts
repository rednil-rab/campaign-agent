import { describe, expect, it } from 'vitest';
import type { QkCampaign, QuestkeeperClient } from '../questkeeper';
import { describeAction, sanitizePayload, toEntity } from './actions';
import {
  applyRecordAction,
  describeRecordAction,
  isRecordTool,
  sanitizeRecordPayload,
  validateRecordAction,
} from './recordActions';

const campaign: QkCampaign = {
  id: 'c1',
  name: 'Camp',
  statDefinitions: [
    { id: 'hp', name: 'Max HP' },
    { id: 'ac', name: 'Armor Class' },
  ],
  characters: [{ id: 'pc1', name: 'Kael', inventory: [{ id: 'i-torch', name: 'Torch', quantity: 1, notes: '' }] }],
  sessions: [{ id: 's1', number: 1, title: 'Start', summary: '' }],
};

function fakeClient() {
  const calls: { method: string; args: unknown[] }[] = [];
  const record = (method: string, result?: unknown) => async (...args: unknown[]) => {
    calls.push({ method, args });
    return result;
  };
  const client = {
    agentToken: record('agentToken', 'agent-tok'),
    patchCharacter: record('patchCharacter'),
    createSession: record('createSession'),
    patchSession: record('patchSession'),
    endSession: record('endSession'),
  } as unknown as QuestkeeperClient;
  return { client, calls };
}

describe('sanitizeRecordPayload', () => {
  it('keeps only known fields and drops bad stat values, long conditions and bad dates', () => {
    const out = sanitizeRecordPayload('update_character', {
      characterId: 'pc1',
      secret: 'x',
      stats: [{ statId: 'hp', value: 12 }, { statId: 'ac', value: 2.5 }, { statId: 'hp', value: 'many' }, { value: 3 }],
      conditions: ['poisoned'],
      items: [{ name: 'Rope', quantity: 2, extra: 1 }, { name: '', quantity: 1 }, { name: 'Gem', quantity: -1 }],
      removeItemIds: ['i-torch', 7],
    });
    expect(out).toEqual({
      characterId: 'pc1',
      stats: [{ statId: 'hp', value: 12 }],
      conditions: ['poisoned'],
      items: [{ name: 'Rope', quantity: 2, notes: '' }],
      removeItemIds: ['i-torch'],
    });
    expect(sanitizeRecordPayload('create_session', { title: 'T', playedOn: 'tomorrow', characterIds: ['pc1'] })).toEqual({
      title: 'T',
      characterIds: ['pc1'],
    });
    expect(sanitizeRecordPayload('create_session', { title: 'T', playedOn: '2026-12-01' })).toMatchObject({ playedOn: '2026-12-01' });
  });

  it('keeps an explicit empty conditions list, which clears the conditions', () => {
    expect(sanitizeRecordPayload('update_character', { characterId: 'pc1', conditions: [] })).toEqual({ characterId: 'pc1', conditions: [] });
  });

  it('drops the conditions field when any entry is invalid, so a bad entry can never become "clear all"', () => {
    for (const conditions of [['x'.repeat(41)], ['poisoned', 'x'.repeat(41)], [' '], [7], ['poisoned', 7], 'poisoned']) {
      expect(sanitizeRecordPayload('update_character', { characterId: 'pc1', stats: [{ statId: 'hp', value: 1 }], conditions })).not.toHaveProperty('conditions');
    }
    const tooMany = Array.from({ length: 21 }, (_, i) => `c${i}`);
    expect(sanitizeRecordPayload('update_character', { characterId: 'pc1', conditions: tooMany })).not.toHaveProperty('conditions');
  });

  it('caps list lengths and text sizes', () => {
    const many = Array.from({ length: 60 }, (_, i) => `id${i}`);
    const out = sanitizeRecordPayload('update_character', {
      characterId: 'pc1',
      removeItemIds: many,
      stats: many.map((id) => ({ statId: id, value: 1 })),
    }) as { removeItemIds: string[]; stats: unknown[] };
    expect(out.removeItemIds).toHaveLength(20);
    expect(out.stats).toHaveLength(20);
    expect(sanitizeRecordPayload('create_session', { title: 'T', characterIds: many }).characterIds).toHaveLength(50);
    expect((sanitizeRecordPayload('update_session', { sessionId: 's1', note: 'n'.repeat(5000) }).note as string).length).toBe(2000);
  });

  it('keeps the session and end fields', () => {
    expect(sanitizeRecordPayload('update_session', { sessionId: 's1', title: 'New', summary: 'S', note: 'N', x: 1 })).toEqual({
      sessionId: 's1',
      title: 'New',
      summary: 'S',
      note: 'N',
    });
    expect(sanitizeRecordPayload('end_session', { sessionId: 's1', x: 1 })).toEqual({ sessionId: 's1' });
  });
});

describe('validateRecordAction', () => {
  it('accepts a valid update', () => {
    expect(validateRecordAction(campaign, 'update_character', { characterId: 'pc1', stats: [{ statId: 'hp', value: 12 }] })).toBeNull();
    expect(validateRecordAction(campaign, 'end_session', { sessionId: 's1' })).toBeNull();
  });

  it('names the problem when an id is not in the campaign', () => {
    expect(validateRecordAction(campaign, 'update_character', { characterId: 'ghost', conditions: ['x'] })).toMatch(/character/i);
    expect(validateRecordAction(campaign, 'update_character', { characterId: 'pc1', stats: [{ statId: 'ghost', value: 1 }] })).toMatch(/stat/i);
    expect(validateRecordAction(campaign, 'update_session', { sessionId: 'ghost', note: 'x' })).toMatch(/session/i);
    expect(validateRecordAction(campaign, 'end_session', { sessionId: 'ghost' })).toMatch(/session/i);
    expect(validateRecordAction(campaign, 'create_session', { title: 'T', characterIds: ['ghost'] })).toMatch(/character/i);
  });

  it('rejects updates that change nothing and sessions without a title', () => {
    expect(validateRecordAction(campaign, 'update_character', { characterId: 'pc1' })).toMatch(/nothing/i);
    expect(validateRecordAction(campaign, 'update_session', { sessionId: 's1' })).toMatch(/nothing/i);
    expect(validateRecordAction(campaign, 'create_session', {})).toMatch(/title/i);
  });

  it('refuses to remove an item the character does not have', () => {
    expect(validateRecordAction(campaign, 'update_character', { characterId: 'pc1', removeItemIds: ['ghost'] })).toMatch(/item/i);
    expect(validateRecordAction(campaign, 'update_character', { characterId: 'pc1', removeItemIds: ['i-torch'] })).toBeNull();
    expect(validateRecordAction(campaign, 'update_character', { characterId: 'pc1', removeItemIds: ['i-torch', 'ghost'] })).toMatch(/item/i);
  });

  it('copes with a campaign that has no characters, stats or sessions', () => {
    const bare: QkCampaign = { id: 'c', name: 'Bare' };
    expect(validateRecordAction(bare, 'update_character', { characterId: 'pc1', conditions: ['x'] })).toMatch(/character/i);
    expect(validateRecordAction(bare, 'end_session', { sessionId: 's1' })).toMatch(/session/i);
  });
});

describe('describeRecordAction', () => {
  it('names records and stats instead of ids', () => {
    const text = describeRecordAction(campaign, 'update_character', {
      characterId: 'pc1',
      stats: [{ statId: 'hp', value: 12 }],
      conditions: ['poisoned'],
      items: [{ name: 'Rope', quantity: 2, notes: '' }],
      removeItemIds: ['i-torch'],
    });
    expect(text).toContain('**Kael**');
    expect(text).toContain('Max HP → 12');
    expect(text).toContain('conditions → poisoned (was: none)');
    expect(text).toContain('add Rope ×2');
    expect(text).toContain('remove Torch');
    expect(text).not.toContain('pc1');
    expect(text).not.toContain('i-torch');
  });

  it('shows that conditions replace the list, and whether an item is added or updated', () => {
    const withConditions: QkCampaign = {
      ...campaign,
      characters: [{ id: 'pc1', name: 'Kael', conditions: ['prone', 'stunned'], inventory: [{ id: 'i-torch', name: 'Torch', quantity: 1, notes: '' }] }],
    };
    const text = describeRecordAction(withConditions, 'update_character', {
      characterId: 'pc1',
      conditions: ['poisoned'],
      items: [{ id: 'i-torch', name: 'Torch', quantity: 5, notes: '' }, { id: 'i-new', name: 'Gem', quantity: 1, notes: '' }, { name: 'Rope', quantity: 2, notes: '' }],
    });
    expect(text).toContain('conditions → poisoned (was: prone, stunned)');
    expect(text).toContain('update Torch ×5');
    expect(text).toContain('add Gem ×1');
    expect(text).toContain('add Rope ×2');
  });

  it('describes sessions', () => {
    expect(describeRecordAction(campaign, 'create_session', { title: 'Marsh', playedOn: '2026-12-01' })).toContain('**Marsh**');
    expect(describeRecordAction(campaign, 'update_session', { sessionId: 's1', note: 'The bridge fell.' })).toContain('The bridge fell.');
    expect(describeRecordAction(campaign, 'end_session', { sessionId: 's1' })).toContain('**Start**');
  });

  it('says there are no conditions when the list is cleared', () => {
    expect(describeRecordAction(campaign, 'update_character', { characterId: 'pc1', conditions: [] })).toMatch(/clear all conditions/i);
  });
});

describe('routing through actions.ts', () => {
  it('sanitizes and describes record tools there, and never turns them into saved entities', () => {
    expect(isRecordTool('update_character')).toBe(true);
    expect(isRecordTool('generate_npc')).toBe(false);
    expect(sanitizePayload('end_session', { sessionId: 's1', x: 1 })).toEqual({ sessionId: 's1' });
    expect(describeAction('end_session', { sessionId: 's1' }, campaign)).toContain('Start');
    expect(toEntity('update_character', { characterId: 'pc1' })).toBeNull();
  });
});

describe('applyRecordAction', () => {
  it('update_character mints with the action id, then patches with the action id as request id', async () => {
    const { client, calls } = fakeClient();
    await applyRecordAction(client, 'cookie', 'c1', 'act-1', 'update_character', {
      characterId: 'pc1',
      stats: [{ statId: 'hp', value: 12 }],
      conditions: ['poisoned'],
      items: [{ name: 'Rope', quantity: 2, notes: '' }, { id: 'i-gem', name: 'Gem', quantity: 1, notes: 'red' }],
      removeItemIds: ['i-torch'],
    });
    expect(calls[0]).toEqual({ method: 'agentToken', args: ['cookie', 'c1', 'act-1'] });
    expect(calls[1]).toEqual({
      method: 'patchCharacter',
      args: [
        'agent-tok',
        'pc1',
        {
          id: 'act-1',
          stats: { hp: 12 },
          conditions: ['poisoned'],
          inventory: {
            upsert: [
              { id: 'act-1:0', name: 'Rope', quantity: 2, notes: '' },
              { id: 'i-gem', name: 'Gem', quantity: 1, notes: 'red' },
            ],
            remove: ['i-torch'],
          },
        },
      ],
    });
  });

  it('create_session uses the action id as the session id', async () => {
    const { client, calls } = fakeClient();
    await applyRecordAction(client, 'cookie', 'c1', 'act-2', 'create_session', { title: 'Marsh', summary: 'S', playedOn: '2026-12-01', characterIds: ['pc1'] });
    expect(calls[1]).toEqual({
      method: 'createSession',
      args: ['agent-tok', { id: 'act-2', title: 'Marsh', summary: 'S', playedOn: '2026-12-01', characterIds: ['pc1'] }],
    });
  });

  it('update_session and end_session call their routes', async () => {
    const { client, calls } = fakeClient();
    await applyRecordAction(client, 'cookie', 'c1', 'act-3', 'update_session', { sessionId: 's1', note: 'N' });
    await applyRecordAction(client, 'cookie', 'c1', 'act-4', 'end_session', { sessionId: 's1' });
    expect(calls.filter((c) => c.method !== 'agentToken')).toEqual([
      { method: 'patchSession', args: ['agent-tok', 's1', { id: 'act-3', note: 'N' }] },
      { method: 'endSession', args: ['agent-tok', 's1'] },
    ]);
  });

  it('sends identical turn and request ids when applied twice', async () => {
    const { client, calls } = fakeClient();
    const payload = { characterId: 'pc1', items: [{ name: 'Rope', quantity: 1, notes: '' }] };
    await applyRecordAction(client, 'cookie', 'c1', 'act-5', 'update_character', payload);
    await applyRecordAction(client, 'cookie', 'c1', 'act-5', 'update_character', payload);
    expect(calls[0]).toEqual(calls[2]);
    expect(calls[1]).toEqual(calls[3]);
  });
});
