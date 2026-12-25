/** Shown for any URL that does not match a route. */
import { ButtonLink } from '../components/Button';
import EmptyState from '../components/EmptyState';
import PageHeader from '../components/PageHeader';

export default function NotFoundPage() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        title="There is nothing at this address."
        message="The link may be old, or the session or approval no longer exists."
        action={
          <ButtonLink to="/" variant="primary">
            Back to the overview
          </ButtonLink>
        }
      />
    </>
  );
}
