/**
 * Architecture screen. Placeholder so the route and navigation can be tested;
 * the real screen replaces this file in its own commit.
 */
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';

export default function ArchitecturePage() {
  return (
    <>
      <PageHeader title="Architecture" />
      <EmptyState title="Coming soon" message="Pipeline diagram (built in a following commit)." />
    </>
  );
}
