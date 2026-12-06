import { describe, expect, it } from 'vitest';
import { suggestFrom } from '../src/team-sets';

const p = (id: string, name: string, role: string, boss: string | null, email = `${id}@x.com`) => ({ id, name, role, boss, email });

describe('team set suggestions', () => {
  // GM > manager > two engineers > a supervisor each > crews.
  const people = [
    p('gm', 'Gita GM', 'management', null),
    p('mgr', 'Mohan Manager', 'project_manager', 'gm'),
    p('e1', 'Esha Engineer', 'supervisor', 'mgr'),
    p('e2', 'Eli Engineer', 'supervisor', 'mgr'),
    p('s1', 'Joseph Thomas', 'supervisor', 'e1'),
    p('s2', 'Suresh Kumar', 'supervisor', 'e2'),
    p('w1', 'Worker One', 'employee', 's1'),
    p('w2', 'Worker Two', 'employee', 's1', 'w2@no-login.invalid'),
    p('w3', 'Worker Three', 'employee', 's2'),
  ];

  it('makes one team per front-line lead: their crew and the chain above, never the GM', () => {
    const s = suggestFrom(people, [], () => null);
    expect(s.map((x) => x.name)).toEqual(['Team Joseph', 'Team Suresh']);
    expect(s[0].memberIds.sort()).toEqual(['e1', 'mgr', 's1', 'w1', 'w2'].sort());
    expect(s[1].memberIds.sort()).toEqual(['e2', 'mgr', 's2', 'w3'].sort());
    expect(s[0].why).toContain('Joseph Thomas and the 2 people');
    expect(s.flatMap((x) => x.memberIds)).not.toContain('gm');
  });

  it('leaves out a team already saved with the same people', () => {
    const saved = [{ id: 't', name: 'Team A', trade: 'steel', memberIds: ['mgr', 'e1', 's1', 'w1', 'w2'] }];
    expect(suggestFrom(people, saved, () => null).map((x) => x.name)).toEqual(['Team Suresh']);
  });

  it('guesses the trade from the people', () => {
    const s = suggestFrom(people, [], (ids) => (ids.includes('s2') ? 'rebar' : 'steel'));
    expect(s.map((x) => x.trade)).toEqual(['steel', 'rebar']);
  });

  it('a boss with a crew of their own and a sub-supervisor leads one team and is above the other', () => {
    const mixed = [
      p('r', 'Rahul Menon', 'supervisor', 'v'),
      p('v', 'Vivek S', 'project_manager', null),
      p('a', 'Ann A', 'employee', 'r'),
      p('su', 'Suresh K', 'supervisor', 'r'),
      p('b', 'Bob B', 'employee', 'su'),
    ];
    const s = suggestFrom(mixed, [], () => null);
    expect(s.map((x) => [x.name, x.memberIds.sort().join(',')])).toEqual([
      ['Team Rahul', ['a', 'r', 'v'].sort().join(',')],
      ['Team Suresh', ['b', 'r', 'su', 'v'].sort().join(',')],
    ]);
  });

  it('with no reporting lines, suggests one team of everyone but the GM', () => {
    const flat = [p('gm', 'Gita GM', 'management', null), p('a', 'A A', 'employee', null), p('b', 'B B', 'employee', null)];
    const s = suggestFrom(flat, [], () => null);
    expect(s).toHaveLength(1);
    expect(s[0].memberIds.sort()).toEqual(['a', 'b']);
  });
});
