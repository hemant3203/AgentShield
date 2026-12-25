/**
 * Approvals screen. Placeholder so the route and navigation can be tested;
 * the real screen replaces this file in its own commit.
 */
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';

export default function ApprovalsPage() {
  return (
    <>
      <PageHeader title="Approvals" />
      <EmptyState title="Coming soon" message="Human approval queue (built in a following commit)." />
    </>
  );
}
