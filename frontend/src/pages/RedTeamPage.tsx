/**
 * Red-team & evaluation screen. Placeholder so the route and navigation can be tested;
 * the real screen replaces this file in its own commit.
 */
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';

export default function RedTeamPage() {
  return (
    <>
      <PageHeader title="Red-team & evaluation" />
      <EmptyState title="Coming soon" message="Attack suite results (built in a following commit)." />
    </>
  );
}
