import { describe, expect, it } from 'vitest';
import { decisionFor } from './server/route';

const HR = { hr: true, supervisor: false };
const SUP = { hr: false, supervisor: true };
const fresh = { hasSupervisor: true, endorsed: false, askedBySupervisor: false };

describe('leave approval routes', () => {
  it('either: supervisor or HR decides', () => {
    expect(decisionFor('either', SUP, fresh)).toBe('final');
    expect(decisionFor('either', HR, fresh)).toBe('final');
  });

  it('supervisor only: HR steps in only without a supervisor or when the supervisor asked', () => {
    expect(decisionFor('supervisor', SUP, fresh)).toBe('final');
    expect(decisionFor('supervisor', HR, fresh)).toBeNull();
    expect(decisionFor('supervisor', HR, { ...fresh, hasSupervisor: false })).toBe('final');
    expect(decisionFor('supervisor', HR, { ...fresh, askedBySupervisor: true })).toBe('final');
  });

  it('HR only', () => {
    expect(decisionFor('hr', SUP, fresh)).toBeNull();
    expect(decisionFor('hr', HR, fresh)).toBe('final');
  });

  it('supervisor then HR', () => {
    expect(decisionFor('supervisor_hr', SUP, fresh)).toBe('endorse');
    expect(decisionFor('supervisor_hr', HR, fresh)).toBeNull();
    expect(decisionFor('supervisor_hr', SUP, { ...fresh, endorsed: true })).toBeNull();
    expect(decisionFor('supervisor_hr', HR, { ...fresh, endorsed: true })).toBe('final');
    expect(decisionFor('supervisor_hr', HR, { ...fresh, askedBySupervisor: true })).toBe('final');
    expect(decisionFor('supervisor_hr', HR, { ...fresh, hasSupervisor: false })).toBe('final');
    expect(decisionFor('supervisor_hr', { hr: true, supervisor: true }, fresh)).toBe('final');
  });
});
