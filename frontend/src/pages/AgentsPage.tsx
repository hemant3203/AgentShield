/**
 * Agents & policies screen. Placeholder so the route and navigation can be tested;
 * the real screen replaces this file in its own commit.
 */
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';

export default function AgentsPage() {
  return (
    <>
      <PageHeader title="Agents & policies" />
      <EmptyState title="Coming soon" message="Agent registry, policies and kill switch (built in a following commit)." />
    </>
  );
}
