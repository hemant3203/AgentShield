/**
 * Root component: client-side routes for every dashboard screen.
 *
 * All routes render inside <Layout> (sidebar + main area). The URL holds the
 * selected entity (session id, approval id) so links from the live events
 * table, the approval queue and Slack messages open the right item, and the
 * browser back button works as expected.
 */
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import AgentsPage from './pages/AgentsPage';
import ApprovalsPage from './pages/ApprovalsPage';
import ArchitecturePage from './pages/ArchitecturePage';
import LiveDemoPage from './pages/LiveDemoPage';
import NotFoundPage from './pages/NotFoundPage';
import OverviewPage from './pages/OverviewPage';
import PlaygroundPage from './pages/PlaygroundPage';
import RedTeamPage from './pages/RedTeamPage';
import SessionReplayPage from './pages/SessionReplayPage';
import SessionsPage from './pages/SessionsPage';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<OverviewPage />} />
          <Route path="sessions" element={<SessionsPage />} />
          <Route path="sessions/:sessionId" element={<SessionReplayPage />} />
          <Route path="approvals" element={<ApprovalsPage />} />
          <Route path="approvals/:approvalId" element={<ApprovalsPage />} />
          <Route path="agents" element={<AgentsPage />} />
          <Route path="redteam" element={<RedTeamPage />} />
          <Route path="architecture" element={<ArchitecturePage />} />
          {/* Dev/test only on the backend; the pages explain a 404. */}
          <Route path="demo" element={<LiveDemoPage />} />
          <Route path="playground" element={<PlaygroundPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
