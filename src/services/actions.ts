import type { QkCampaign, EntityKind } from '../questkeeper';
import type { ToolName } from '../models/types';
import { describeRecordAction, isRecordTool, sanitizeRecordPayload } from './recordActions';

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const section = (label: string, value: string) => (value ? `${label}: ${value}` : '');

const FIELDS: Record<'generate_npc' | 'generate_encounter' | 'suggest_quest_hook' | 'roll_dice', { text: string[]; lists: string[] }> = {
  generate_npc: { text: ['name', 'role', 'location', 'disposition', 'appearance', 'personality', 'motivation'], lists: [] },
  generate_encounter: { text: ['name', 'difficulty', 'terrain'], lists: ['enemies', 'treasures'] },
  suggest_quest_hook: { text: ['title', 'summary', 'reward'], lists: ['complications'] },
  roll_dice: { text: ['dice', 'reason'], lists: [] },
};

/** Keeps only the known fields of a model-supplied payload, with their expected types and sizes. */
export function sanitizePayload(type: ToolName, payload: Record<string, unknown>): Record<string, unknown> {
  if (isRecordTool(type)) return sanitizeRecordPayload(type, payload);
  const out: Record<string, unknown> = {};
  for (const key of FIELDS[type].text) {
    const value = str(payload[key], 2000);
    if (value) out[key] = value;
  }
  for (const key of FIELDS[type].lists) {
    const value = list(payload[key]).slice(0, 20).map((x) => x.trim().slice(0, 300)).filter(Boolean);
    if (value.length) out[key] = value;
  }
  return out;
}

/** Human-readable text for what the assistant suggested. Record tools need the campaign to name what they change. */
export function describeAction(type: ToolName, p: Record<string, unknown>, campaign: QkCampaign = { id: '', name: '' }): string {
  if (isRecordTool(type)) return describeRecordAction(campaign, type, p);
  const lines =
    type === 'generate_npc'
      ? [`**${str(p.name, 80)}** (${str(p.role, 80)})`, section('Location', str(p.location, 80)), section('Appearance', str(p.appearance, 500)), section('Personality', str(p.personality, 500)), section('Motivation', str(p.motivation, 500))]
      : type === 'generate_encounter'
        ? [`**${str(p.name, 120)}** (${str(p.difficulty, 20)})`, section('Terrain', str(p.terrain, 300)), section('Enemies', list(p.enemies).join('; ')), section('Treasure', list(p.treasures).join('; '))]
        : type === 'suggest_quest_hook'
          ? [`**${str(p.title, 120)}**`, str(p.summary, 1000), section('Reward', str(p.reward, 300)), section('Complications', list(p.complications).join('; '))]
          : [section('Roll', str(p.dice, 20))];
  return lines.filter(Boolean).join('\n');
}

export type SaveableAction = { kind: EntityKind; build: (id: string) => { id: string } & Record<string, unknown> };

/** Maps a suggestion onto a Questkeeper entity, or null when the suggestion is informational only. */
export function toEntity(type: ToolName, p: Record<string, unknown>): SaveableAction | null {
  if (type === 'generate_npc') {
    const disposition = ['ally', 'neutral', 'hostile', 'unknown'].includes(p.disposition as string)
      ? (p.disposition as string)
      : 'unknown';
    const description = [section('Appearance', str(p.appearance, 1500)), section('Personality', str(p.personality, 1500)), section('Motivation', str(p.motivation, 1500))]
      .filter(Boolean)
      .join('\n');
    return {
      kind: 'npcs',
      build: (id) => ({ id, name: str(p.name, 80) || 'Unnamed NPC', role: str(p.role, 80), location: str(p.location, 80), disposition, description }),
    };
  }
  if (type === 'suggest_quest_hook') {
    const description = [str(p.summary, 2500), section('Reward', str(p.reward, 500)), section('Complications', list(p.complications).join('; ').slice(0, 1500))]
      .filter(Boolean)
      .join('\n\n');
    return {
      kind: 'quests',
      build: (id) => ({ id, title: str(p.title, 120) || 'Untitled quest', status: 'dormant', description, prerequisiteQuestIds: [] }),
    };
  }
  return null;
}

const items = (v: unknown, fmt: (x: Record<string, unknown>) => string, limit: number): string => {
  const rows = Array.isArray(v) ? v.slice(0, limit) : [];
  return rows.map((x) => fmt(x as Record<string, unknown>)).filter(Boolean).join('\n');
};

const records = (v: unknown): Record<string, unknown>[] =>
  (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x));

/** Whole lines only, in order, until the budget is used up. */
const withinBudget = (lines: string[], budget: number): string => {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    if (used + line.length + 1 > budget) break;
    out.push(line);
    used += line.length + 1;
  }
  return out.join('\n');
};

const CONTEXT_LIMIT = 8000;

/**
 * A compact summary of the campaign for the model; never the whole document. Ids appear in brackets so the
 * model can name a record to change. Lines are built from known fields only, so DM notes cannot get in.
 * Each section has its own budget, so a long character list cannot push out the session ids.
 */
export function campaignContext(c: QkCampaign): string {
  const defs = records(c.statDefinitions).slice(0, 30);
  const defLine = defs.length ? `Stats: ${defs.map((d) => `${str(d.name, 40)} [${str(d.id, 40)}]`).join(', ')}`.slice(0, 400) : '';

  const classes = records(c.classes);
  const characters = records(c.characters)
    .slice(0, 20)
    .map((p) => {
      const className = str(p.characterClass, 40) || str(classes.find((o) => o.id === p.classId)?.name, 40);
      const values = typeof p.stats === 'object' && p.stats ? (p.stats as Record<string, unknown>) : {};
      const stats = defs.filter((d) => typeof values[String(d.id)] === 'number').map((d) => `${str(d.name, 40)}[${str(d.id, 40)}]=${String(values[String(d.id)])}`);
      const conditions = (Array.isArray(p.conditions) ? p.conditions : []).filter((x): x is string => typeof x === 'string').slice(0, 20).map((x) => x.slice(0, 40));
      const gear = records(p.inventory).slice(0, 20).map((i) => `${str(i.name, 40)}[${str(i.id, 40)}] x${String(i.quantity)}`);
      const parts = [stats.join(', '), conditions.length ? `conditions: ${conditions.join(', ')}` : '', gear.length ? `items: ${gear.join(', ')}` : ''].filter(Boolean);
      return `- ${str(p.name, 60)} [${str(p.id, 40)}]${className ? ` ${className}` : ''}${parts.length ? `: ${parts.join('; ')}` : ''}`.slice(0, 400);
    });

  const sessionLines = records(c.sessions)
    .slice(-5)
    .map((s) => `- [${str(s.id, 40)}] Session ${String(s.number)}: ${str(s.title, 80)}${s.endedAt ? ' (ended)' : ''} ${str(s.summary, 300)}`.trimEnd());
  // Newest first, so a tight budget drops the oldest session rather than the latest.
  const sessions = withinBudget([...sessionLines].reverse(), 2000).split('\n').filter(Boolean).reverse().join('\n');

  const npcs = withinBudget(items(c.npcs, (n) => `- ${str(n.name, 80)} (${str(n.role, 80)}, ${str(n.disposition, 20)})`, 40).split('\n').filter(Boolean), 1000);
  const quests = withinBudget(items(c.quests, (q) => `- ${str(q.title, 120)} [${str(q.status, 20)}]`, 40).split('\n').filter(Boolean), 600);

  return [
    `Campaign: ${str(c.name, 80)}`,
    defLine,
    characters.length && `Characters:\n${withinBudget(characters, 4000)}`,
    sessions && `Recent sessions:\n${sessions}`,
    npcs && `NPCs:\n${npcs}`,
    quests && `Quests:\n${quests}`,
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, CONTEXT_LIMIT);
}
