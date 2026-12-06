import { describe, expect, it } from 'vitest';
import { mixBundlePortals, planPortals } from '../src/plan-portals';

describe('portals a plan includes', () => {
  it('reads single, combined and mixed plans', () => {
    expect(planPortals('sales_users')).toEqual(['sales']);
    expect(planPortals('timesheet_sales_growth')).toEqual(['timesheet', 'sales']);
    expect(planPortals('factory_users')).toEqual(['sales', 'procurement', 'production', 'quality']);
    expect(planPortals('mix-hr-sales_users')).toEqual(['hr', 'sales']);
  });

  it('does not limit custom deals or plan ids it does not know', () => {
    expect(planPortals('custom')).toBeNull();
    expect(planPortals('something_new_users')).toBeNull();
  });

  it('accepts only sorted, known, distinct portals in a mix', () => {
    expect(mixBundlePortals('mix-procurement-sales')).toEqual(['procurement', 'sales']);
    expect(mixBundlePortals('mix-sales-procurement')).toBeUndefined();
    expect(mixBundlePortals('mix-sales')).toBeUndefined();
    expect(mixBundlePortals('mix-sales-sales')).toBeUndefined();
    expect(mixBundlePortals('mix-crm-sales')).toBeUndefined();
  });
});
