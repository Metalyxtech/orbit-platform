import Link from 'next/link';

/** Shown above a timesheet when the company has no active projects yet, so the Project list is empty. */
export function NoProjects({ admin }: { admin: boolean }) {
  return (
    <div className="o-banner info o-row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <span>
        <strong>No projects yet.</strong>{' '}
        {admin
          ? 'Add your projects and their cost codes, then everyone can book hours to them.'
          : 'Ask your company admin to add projects and cost codes. You can still enter hours and pick the project later.'}
      </span>
      {admin && (
        <Link className="o-btn small primary" href="/timesheet/admin/projects">
          Add projects
        </Link>
      )}
    </div>
  );
}
