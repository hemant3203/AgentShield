/**
 * Session replay screen. Placeholder so the route and navigation can be tested;
 * the real screen replaces this file in its own commit.
 */
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';

export default function SessionReplayPage() {
  return (
    <>
      <PageHeader title="Session replay" />
      <EmptyState title="Coming soon" message="Step-by-step replay of one session (built in a following commit)." />
    </>
  );
}
