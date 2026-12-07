/**
 * App — the Hiring Engine root. A state-based view router (mirroring the v8 `App` `view` model)
 * gated on HR sign-in. Holds the in-flight role for the Post → Publish → Success flow and the
 * public-preview modal. Screens not built in this task route to a placeholder.
 *
 * A tiny `/_ui` escape hatch renders the design-system demo page for the CP1 v8-parity check
 * (open with `#_ui` in the URL).
 */
import { useEffect, useState } from 'react';
import type {
  Role,
  ApplicationWithCandidate,
  SuggestedMatch,
  CandidateSummary,
} from '@artpark/shared-types';
import { useAuth } from './auth/authContext.js';
import type { View } from './navigation.js';
import { SignIn } from './screens/SignIn.js';
import { Dashboard } from './screens/Dashboard.js';
import { PostRole } from './screens/PostRole.js';
import { PublishRole } from './screens/PublishRole.js';
import { PublishSuccess } from './screens/PublishSuccess.js';
import { RolesList } from './screens/RolesList.js';
import { RoleDetail } from './screens/RoleDetail.js';
import { ApplicationsReceived } from './screens/ApplicationsReceived.js';
import { CandidatePool } from './screens/CandidatePool.js';
import { PipelineBoard } from './screens/PipelineBoard.js';
import { MarketingScreen } from './screens/MarketingScreen.js';
import { SettingsPage } from './screens/SettingsPage.js';
import { PlaceholderScreen } from './screens/PlaceholderScreen.js';
import { PublicRolePreviewModal } from './components/PublicRolePreviewModal.js';
import { CandidateModal } from './components/applications/CandidateModal.js';
import { DesignSystemDemo } from './ui/DesignSystemDemo.js';

export function App() {
  const { user } = useAuth();
  const [view, setView] = useState<View>('dashboard');
  const [pendingRole, setPendingRole] = useState<Role | null>(null);
  const [previewRole, setPreviewRole] = useState<Role | null>(null);
  // The role whose detail/applications are open, and the candidate shown in the modal — either an
  // application (decidable) or a suggested pool match (not yet applied). At most one is set.
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [openApplication, setOpenApplication] = useState<ApplicationWithCandidate | null>(null);
  const [openSuggested, setOpenSuggested] = useState<SuggestedMatch | null>(null);
  // A plain pool candidate opened from the Candidate Pool (read-only, no role/FIT in scope).
  const [openPoolCandidate, setOpenPoolCandidate] = useState<CandidateSummary | null>(null);
  // The role whose Marketing panel is open (null = the live-roles picker).
  const [marketingRoleId, setMarketingRoleId] = useState<string | null>(null);
  // The DRAFT being edited in the Post-a-Role form (null = a fresh "post a new role").
  const [editDraftId, setEditDraftId] = useState<string | null>(null);
  const [showDemo, setShowDemo] = useState(
    typeof window !== 'undefined' && window.location.hash === '#_ui',
  );

  // The auth context drives the api-client bearer token directly on sign-in/out.

  useEffect(() => {
    const onHash = () => setShowDemo(window.location.hash === '#_ui');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const onNav = (v: View) => {
    if (v === 'signin') {
      setView('dashboard'); // signOut() clears the user; the sign-in gate below takes over
      return;
    }
    // Navigating to "Post a Role" from the nav is always a FRESH post — clear any draft-edit target.
    // (editDraft() below sets it right before switching to 'post', so this doesn't clobber that.)
    if (v === 'post') setEditDraftId(null);
    setView(v);
    window.scrollTo(0, 0);
  };

  const openRole = (roleId: string) => {
    setSelectedRoleId(roleId);
    setView('role-detail');
    window.scrollTo(0, 0);
  };

  // Open a saved DRAFT in the Post-a-Role form for editing (from the draft list or a role's "Edit").
  const editDraft = (roleId: string) => {
    setEditDraftId(roleId);
    setView('post');
    window.scrollTo(0, 0);
  };

  const marketRole = (roleId: string) => {
    setMarketingRoleId(roleId);
    setView('marketing');
    window.scrollTo(0, 0);
  };

  if (showDemo) return <DesignSystemDemo />;

  if (!user) return <SignIn />;

  // A TIR now runs the SAME full portal as HR (Dashboard, Jobs Posted, Applications, Candidate Pool,
  // Pipeline, Marketing, Settings + Post a Role). Isolation to "my roles only" is enforced server-side
  // (every API read is owner-scoped), and the capability map grants the TIR these screens. So the
  // former self-contained HiringManagerPortal fork is gone — both personas flow through this switch;
  // the Sidebar labels it "TIR PORTAL" and shows "Post a Role" only for the authoring (TIR) persona.

  const screen = (() => {
    switch (view) {
      case 'dashboard':
        return <Dashboard onNav={onNav} />;
      case 'roles':
        return <RolesList onNav={onNav} onOpenRole={openRole} />;
      case 'applications':
        return <ApplicationsReceived onNav={onNav} onOpenCandidate={setOpenApplication} />;
      case 'candidates':
        return <CandidatePool onNav={onNav} onOpenCandidate={setOpenPoolCandidate} />;
      case 'pipeline':
        return <PipelineBoard onNav={onNav} onOpenCandidate={setOpenApplication} />;
      case 'marketing':
        return (
          <MarketingScreen
            onNav={onNav}
            roleId={marketingRoleId}
            onSelectRole={setMarketingRoleId}
          />
        );
      case 'settings':
        return <SettingsPage onNav={onNav} />;
      case 'role-detail':
        return selectedRoleId ? (
          <RoleDetail
            roleId={selectedRoleId}
            onNav={onNav}
            onOpenCandidate={setOpenApplication}
            onOpenSuggested={setOpenSuggested}
            onMarketRole={marketRole}
            onEditDraft={editDraft}
          />
        ) : (
          <RolesList onNav={onNav} onOpenRole={openRole} />
        );
      case 'post':
        // Post a new role, OR edit a saved draft (editDraftId) in the same form. The form loads the
        // draft, updates it on save, and can publish it. `onEditDraft` lets the drafts list on the page
        // switch which draft is loaded.
        return (
          <PostRole
            onNav={onNav}
            {...(editDraftId ? { editDraftId } : {})}
            onEditDraft={editDraft}
          />
        );
      case 'publish':
        return pendingRole ? (
          <PublishRole
            role={pendingRole}
            onNav={onNav}
            onPublished={(role) => {
              setPendingRole(role);
              setView('publish-success');
            }}
          />
        ) : (
          <Dashboard onNav={onNav} />
        );
      case 'publish-success':
        return pendingRole ? (
          <PublishSuccess role={pendingRole} onNav={onNav} onPreview={setPreviewRole} />
        ) : (
          <Dashboard onNav={onNav} />
        );
      default:
        return <PlaceholderScreen view={view} onNav={onNav} />;
    }
  })();

  return (
    <>
      {screen}
      {previewRole && (
        <PublicRolePreviewModal role={previewRole} onClose={() => setPreviewRole(null)} />
      )}
      {openApplication && (
        <CandidateModal
          application={openApplication}
          onClose={() => setOpenApplication(null)}
          onNavToSettings={() => setView('settings')}
        />
      )}
      {openSuggested && selectedRoleId && (
        <CandidateModal
          suggested={openSuggested}
          roleId={selectedRoleId}
          onClose={() => setOpenSuggested(null)}
        />
      )}
      {openPoolCandidate && (
        <CandidateModal
          poolCandidate={openPoolCandidate}
          onClose={() => setOpenPoolCandidate(null)}
        />
      )}
    </>
  );
}
