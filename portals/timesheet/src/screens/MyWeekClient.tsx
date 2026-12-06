'use client';
import { DEFAULT_FORM, type TimesheetFormId } from '../forms';
import type { WeekView } from '../server/week';
import { formComponents } from './forms/registry';
import { WeekNotice } from './forms/WeekFrame';
import { NoProjects } from './NoProjects';

/** My week: shows the entry form the company admin chose for this person's role. */
export function MyWeekClient({ view, draftKey, formId = DEFAULT_FORM, admin = false }: { view: WeekView; draftKey: string; formId?: TimesheetFormId; admin?: boolean }) {
  const { Form } = formComponents[formId] ?? formComponents[DEFAULT_FORM];
  return (
    <WeekNotice.Provider value={view.options.projects.length === 0 ? <NoProjects admin={admin} /> : null}>
      <Form view={view} draftKey={draftKey} />
    </WeekNotice.Provider>
  );
}
