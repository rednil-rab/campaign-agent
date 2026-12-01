import { describe, expect, it } from 'vitest';
import type { QkCampaign } from '../questkeeper';
import { campaignContext } from './actions';

const base: QkCampaign = {
  id: 'c1',
  name: 'Ashen Crown',
  statDefinitions: [
    { id: 'hp', name: 'Max HP' },
    { id: 'ac', name: 'Armor Class' },
  ],
  classes: [{ id: 'class-paladin', name: 'Paladin' }],
  characters: [
    {
      id: 'pc1',
      name: 'Kael',
      classId: 'class-paladin',
      characterClass: '',
      notes: 'DM-NOTE-MARKER',
      playerNotes: 'PLAYER-NOTE-MARKER',
      stats: { hp: 58, ac: 17, ghost: 9 },
      conditions: ['poisoned', 'prone'],
      inventory: [{ id: 'i-torch', name: 'Torch', quantity: 3, notes: 'ITEM-NOTE' }],
    },
  ],
  npcs: [{ name: 'Mira', role: 'Smith', disposition: 'ally' }],
  quests: [{ title: 'Find the crown', status: 'active' }],
  sessions: Array.from({ length: 7 }, (_, i) => ({ id: `s${i + 1}`, number: i + 1, title: `Session ${i + 1}`, summary: `Summary ${i + 1}`, ...(i === 5 ? { endedAt: '2026-12-01T10:00:00.000Z' } : {}) })),
};

describe('campaignContext', () => {
  it('lists characters with ids, stat values, conditions and items', () => {
    const ctx = campaignContext(base);
    expect(ctx).toContain('Max HP [hp], Armor Class [ac]');
    expect(ctx).toContain('Kael [pc1] Paladin');
    expect(ctx).toContain('Max HP[hp]=58');
    expect(ctx).toContain('Armor Class[ac]=17');
    expect(ctx).toContain('conditions: poisoned, prone');
    expect(ctx).toContain('Torch[i-torch] x3');
    expect(ctx).not.toContain('ghost');
  });

  it('never includes a character’s notes, player notes or item notes', () => {
    const ctx = campaignContext(base);
    for (const marker of ['DM-NOTE-MARKER', 'PLAYER-NOTE-MARKER', 'ITEM-NOTE']) expect(ctx).not.toContain(marker);
  });

  it('lists the last five sessions with ids and an ended marker', () => {
    const ctx = campaignContext(base);
    expect(ctx).not.toContain('[s1]');
    expect(ctx).not.toContain('[s2]');
    expect(ctx).toContain('[s3] Session 3: Session 3');
    expect(ctx).toContain('[s7] Session 7');
    expect(ctx).toMatch(/\[s6\] Session 6: Session 6 \(ended\)/);
    expect(ctx).not.toMatch(/\[s7\][^\n]*\(ended\)/);
  });

  it('still lists NPCs and quests', () => {
    const ctx = campaignContext(base);
    expect(ctx).toContain('Mira (Smith, ally)');
    expect(ctx).toContain('Find the crown [active]');
  });

  it('stays within 8000 characters and keeps character and session ids when the text is long', () => {
    const long = 'x'.repeat(5000);
    const big: QkCampaign = {
      ...base,
      characters: Array.from({ length: 30 }, (_, i) => ({
        id: `pc${i}`,
        name: `Hero ${i} ${long}`,
        characterClass: long,
        conditions: Array.from({ length: 20 }, () => 'c'.repeat(40)),
        inventory: Array.from({ length: 20 }, (_, j) => ({ id: `i${j}`, name: long, quantity: 1 })),
        stats: { hp: 1 },
      })),
      sessions: Array.from({ length: 7 }, (_, i) => ({ id: `s${i + 1}`, number: i + 1, title: long, summary: long })),
      npcs: Array.from({ length: 50 }, () => ({ name: long, role: long, disposition: 'ally' })),
    };
    const ctx = campaignContext(big);
    expect(ctx.length).toBeLessThanOrEqual(8000);
    expect(ctx).toContain('[pc0]');
    expect(ctx).toContain('[s7]');
    expect(ctx).not.toContain('[pc20]');
  });

  it('copes with a campaign that has no characters, stats or sessions', () => {
    expect(campaignContext({ id: 'c', name: 'Bare' })).toBe('Campaign: Bare');
  });
});
