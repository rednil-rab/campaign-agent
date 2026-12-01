import type { ToolName } from '../models/types';

const fn = (name: ToolName, description: string, properties: Record<string, unknown>, required: string[]) => ({
  type: 'function' as const,
  function: { name, description, parameters: { type: 'object', properties, required } },
});

export const tools = [
  fn(
    'generate_npc',
    'Create a new NPC the DM can add to the campaign',
    {
      name: { type: 'string', description: 'NPC name' },
      role: { type: 'string', description: 'Role in the campaign (shopkeeper, villain, ally, etc)' },
      location: { type: 'string', description: 'Where the NPC is usually found' },
      disposition: { type: 'string', enum: ['ally', 'neutral', 'hostile', 'unknown'] },
      appearance: { type: 'string', description: 'Physical description' },
      personality: { type: 'string', description: 'Personality traits and quirks' },
      motivation: { type: 'string', description: 'What drives this NPC' },
    },
    ['name', 'role'],
  ),
  fn(
    'generate_encounter',
    'Describe an encounter (enemies, terrain, rewards). Informational only; it is not saved to the campaign',
    {
      name: { type: 'string' },
      difficulty: { type: 'string', enum: ['easy', 'medium', 'hard', 'deadly'] },
      enemies: { type: 'array', items: { type: 'string' }, description: 'Enemies with counts, names and gear' },
      terrain: { type: 'string' },
      treasures: { type: 'array', items: { type: 'string' } },
    },
    ['name', 'difficulty'],
  ),
  fn(
    'suggest_quest_hook',
    'Suggest a quest the DM can add to the campaign',
    {
      title: { type: 'string' },
      summary: { type: 'string', description: 'Short summary of the quest' },
      reward: { type: 'string' },
      complications: { type: 'array', items: { type: 'string' } },
    },
    ['title', 'summary'],
  ),
  fn(
    'roll_dice',
    'Roll dice for a check, attack or damage',
    {
      dice: { type: 'string', description: 'Dice notation such as 1d20+5 or 2d6' },
      reason: { type: 'string', description: 'What the roll is for' },
    },
    ['dice'],
  ),
  fn(
    'update_character',
    'Change a player character: stats such as HP, conditions, or inventory items. The DM approves before anything is saved. Use ids exactly as shown in brackets in the campaign context.',
    {
      characterId: { type: 'string', description: 'The character id from the context' },
      stats: {
        type: 'array',
        description: 'Stats to set to a whole number',
        items: { type: 'object', properties: { statId: { type: 'string' }, value: { type: 'integer' } }, required: ['statId', 'value'] },
      },
      conditions: { type: 'array', items: { type: 'string' }, description: 'The full list of conditions after the change (replaces the current list)' },
      items: {
        type: 'array',
        description: 'Items to add or set. Include the item id from the context to change an existing item',
        items: {
          type: 'object',
          properties: { id: { type: 'string' }, name: { type: 'string' }, quantity: { type: 'integer' }, notes: { type: 'string' } },
          required: ['name', 'quantity'],
        },
      },
      removeItemIds: { type: 'array', items: { type: 'string' }, description: 'Ids of items to remove' },
    },
    ['characterId'],
  ),
  fn(
    'create_session',
    'Create a new session record',
    {
      title: { type: 'string' },
      summary: { type: 'string' },
      playedOn: { type: 'string', description: 'Date as YYYY-MM-DD; leave out for today' },
      characterIds: { type: 'array', items: { type: 'string' }, description: 'Ids of the characters who attended' },
    },
    ['title'],
  ),
  fn(
    'update_session',
    'Change an existing session. Prefer note, which adds a line to the summary, over summary, which replaces it',
    {
      sessionId: { type: 'string', description: 'The session id from the context' },
      title: { type: 'string' },
      summary: { type: 'string', description: 'Replaces the whole summary' },
      note: { type: 'string', description: 'A line to add to the end of the summary' },
    },
    ['sessionId'],
  ),
  fn('end_session', 'Mark a session as ended', { sessionId: { type: 'string', description: 'The session id from the context' } }, ['sessionId']),
];

export const TOOL_NAMES: readonly ToolName[] = [
  'generate_npc',
  'generate_encounter',
  'suggest_quest_hook',
  'roll_dice',
  'update_character',
  'create_session',
  'update_session',
  'end_session',
];
