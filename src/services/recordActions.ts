import type { ToolName } from '../models/types';
import type { QkCampaign, QuestkeeperClient } from '../questkeeper';

export type RecordToolName = 'update_character' | 'create_session' | 'update_session' | 'end_session';
const RECORD_TOOLS: readonly ToolName[] = ['update_character', 'create_session', 'update_session', 'end_session'];
export const isRecordTool = (t: ToolName): t is RecordToolName => RECORD_TOOLS.includes(t);

type Payload = Record<string, unknown>;
type Rec = Record<string, unknown>;

const MAX_VALUE = 100_000;
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const rows = (v: unknown, max: number): Rec[] =>
  (Array.isArray(v) ? v : []).filter((x): x is Rec => !!x && typeof x === 'object' && !Array.isArray(x)).slice(0, max);
const strings = (v: unknown, itemMax: number, max: number): string[] =>
  (Array.isArray(v) ? v : [])
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter((x) => x && x.length <= itemMax)
    .slice(0, max);
const wholeNumber = (v: unknown, min: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= MAX_VALUE ? v : undefined;
const list = (c: QkCampaign, key: string): Rec[] => rows(c[key], 1000);

/** Keeps only the known fields of a model-supplied payload, with their expected types and sizes. */
export function sanitizeRecordPayload(type: RecordToolName, payload: Payload): Payload {
  const out: Payload = {};
  const put = (key: string, value: unknown) => {
    if (value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0)) out[key] = value;
  };
  switch (type) {
    case 'update_character': {
      put('characterId', str(payload.characterId, 100));
      const stats = rows(payload.stats, 20).flatMap((s) => {
        const statId = str(s.statId, 100);
        const value = typeof s.value === 'number' && Number.isInteger(s.value) && Math.abs(s.value) <= MAX_VALUE ? s.value : undefined;
        return statId && value !== undefined ? [{ statId, value }] : [];
      });
      put('stats', stats);
      // An explicit empty list clears the conditions. Any invalid entry drops the field instead, so a bad
      // entry can never turn "add poisoned" into "clear all conditions".
      if (Array.isArray(payload.conditions)) {
        const conditions = strings(payload.conditions, 40, 20);
        if (conditions.length === payload.conditions.length) out.conditions = conditions;
      }
      const items = rows(payload.items, 20).flatMap((i) => {
        const name = str(i.name, 80);
        const quantity = wholeNumber(i.quantity, 0);
        if (!name || quantity === undefined) return [];
        const id = str(i.id, 100);
        return [{ ...(id ? { id } : {}), name, quantity, notes: str(i.notes, 500) }];
      });
      put('items', items);
      put('removeItemIds', strings(payload.removeItemIds, 100, 20));
      break;
    }
    case 'create_session': {
      put('title', str(payload.title, 120));
      put('summary', str(payload.summary, 5000));
      const playedOn = str(payload.playedOn, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(playedOn) && !Number.isNaN(Date.parse(playedOn))) out.playedOn = playedOn;
      put('characterIds', strings(payload.characterIds, 100, 50));
      break;
    }
    case 'update_session':
      put('sessionId', str(payload.sessionId, 100));
      put('title', str(payload.title, 120));
      put('summary', str(payload.summary, 5000));
      put('note', str(payload.note, 2000));
      break;
    case 'end_session':
      put('sessionId', str(payload.sessionId, 100));
      break;
  }
  return out;
}

const hasId = (rowsOf: Rec[], id: unknown) => typeof id === 'string' && rowsOf.some((r) => r.id === id);
const nameOf = (rowsOf: Rec[], id: unknown, key: string) => str(rowsOf.find((r) => r.id === id)?.[key], 120) || String(id ?? '');

/** A DM-readable reason when the proposal cannot be applied to this campaign, or null when it can. */
export function validateRecordAction(c: QkCampaign, type: RecordToolName, p: Payload): string | null {
  const characters = list(c, 'characters');
  const sessions = list(c, 'sessions');
  switch (type) {
    case 'update_character': {
      const character = characters.find((x) => x.id === p.characterId);
      if (!character) return 'I could not find that character in the campaign.';
      const stats = rows(p.stats, 20);
      const defs = list(c, 'statDefinitions');
      if (stats.some((s) => !hasId(defs, s.statId))) return 'I could not find that stat in this campaign’s game system.';
      const inventory = rows(character.inventory, 500);
      if (strings(p.removeItemIds, 100, 20).some((id) => !hasId(inventory, id))) return 'I could not find that item on this character.';
      if (!stats.length && !('conditions' in p) && !rows(p.items, 20).length && !strings(p.removeItemIds, 100, 20).length) {
        return 'There was nothing to change on that character.';
      }
      return null;
    }
    case 'create_session':
      if (!str(p.title, 120)) return 'A new session needs a title.';
      if (strings(p.characterIds, 100, 50).some((id) => !hasId(characters, id))) return 'I could not find one of those characters in the campaign.';
      return null;
    case 'update_session':
      if (!hasId(sessions, p.sessionId)) return 'I could not find that session in the campaign.';
      if (!str(p.title, 120) && !str(p.summary, 5000) && !str(p.note, 2000)) return 'There was nothing to change on that session.';
      return null;
    case 'end_session':
      return hasId(sessions, p.sessionId) ? null : 'I could not find that session in the campaign.';
  }
}

/** Plain text for the approval card: records and stats are named, never shown as ids. */
export function describeRecordAction(c: QkCampaign, type: RecordToolName, p: Payload): string {
  const characters = list(c, 'characters');
  const sessions = list(c, 'sessions');
  switch (type) {
    case 'update_character': {
      const character = characters.find((x) => x.id === p.characterId);
      const defs = list(c, 'statDefinitions');
      const inventory = rows(character?.inventory, 500);
      const was = strings(character?.conditions, 40, 20);
      const parts = [
        ...rows(p.stats, 20).map((s) => `${nameOf(defs, s.statId, 'name')} → ${String(s.value)}`),
        ...('conditions' in p
          ? [strings(p.conditions, 40, 20).length ? `conditions → ${strings(p.conditions, 40, 20).join(', ')} (was: ${was.join(', ') || 'none'})` : 'clear all conditions']
          : []),
        ...rows(p.items, 20).map((i) => `${hasId(inventory, i.id) ? 'update' : 'add'} ${str(i.name, 80)} ×${String(i.quantity)}`),
        ...strings(p.removeItemIds, 100, 20).map((id) => `remove ${nameOf(inventory, id, 'name')}`),
      ];
      return `Update **${nameOf(characters, p.characterId, 'name')}**: ${parts.join('; ')}`;
    }
    case 'create_session':
      return [`Create session **${str(p.title, 120)}**${str(p.playedOn, 10) ? ` (${str(p.playedOn, 10)})` : ''}`, str(p.summary, 300)].filter(Boolean).join('\n');
    case 'update_session': {
      const parts = [
        str(p.title, 120) && `title → ${str(p.title, 120)}`,
        str(p.summary, 300) && 'replace the summary',
        str(p.note, 300) && `add note: ${str(p.note, 300)}`,
      ].filter(Boolean);
      return `Update session **${nameOf(sessions, p.sessionId, 'title')}**: ${parts.join('; ')}`;
    }
    case 'end_session':
      return `End session **${nameOf(sessions, p.sessionId, 'title')}**`;
  }
}

/**
 * Sends an approved proposal to Questkeeper. The action id is both the turn id and the request id, so
 * pressing Add twice, or retrying after a failure, changes nothing a second time.
 */
export async function applyRecordAction(
  client: QuestkeeperClient,
  qkToken: string,
  campaignId: string,
  actionId: string,
  type: RecordToolName,
  p: Payload,
): Promise<void> {
  const agentToken = await client.agentToken(qkToken, campaignId, actionId);
  switch (type) {
    case 'update_character': {
      const upsert = rows(p.items, 20).map((i, index) => ({
        id: str(i.id, 100) || `${actionId}:${index}`,
        name: str(i.name, 80),
        quantity: i.quantity,
        notes: str(i.notes, 500),
      }));
      const remove = strings(p.removeItemIds, 100, 20);
      const stats = rows(p.stats, 20);
      await client.patchCharacter(agentToken, String(p.characterId), {
        id: actionId,
        ...(stats.length ? { stats: Object.fromEntries(stats.map((s) => [s.statId, s.value])) } : {}),
        ...('conditions' in p ? { conditions: strings(p.conditions, 40, 20) } : {}),
        ...(upsert.length || remove.length ? { inventory: { ...(upsert.length ? { upsert } : {}), ...(remove.length ? { remove } : {}) } } : {}),
      });
      return;
    }
    case 'create_session':
      await client.createSession(agentToken, {
        id: actionId,
        title: str(p.title, 120),
        ...(p.summary ? { summary: str(p.summary, 5000) } : {}),
        ...(p.playedOn ? { playedOn: str(p.playedOn, 10) } : {}),
        ...(strings(p.characterIds, 100, 50).length ? { characterIds: strings(p.characterIds, 100, 50) } : {}),
      });
      return;
    case 'update_session':
      await client.patchSession(agentToken, String(p.sessionId), {
        id: actionId,
        ...(p.title ? { title: str(p.title, 120) } : {}),
        ...(p.summary ? { summary: str(p.summary, 5000) } : {}),
        ...(p.note ? { note: str(p.note, 2000) } : {}),
      });
      return;
    case 'end_session':
      await client.endSession(agentToken, String(p.sessionId));
      return;
  }
}
