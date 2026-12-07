/**
 * The view vocabulary for the Hiring Engine's state-based router (mirrors the v8 `App` `view`
 * string). v1 implements the HR-reachable screens shipped in tasks 1.C.1 + 1.C.2; the remaining
 * screens (roles list, applications, pool, pipeline, role-detail) are later Session C tasks and
 * render a placeholder for now so the shell is fully navigable.
 */
export type View =
  | 'signin'
  | 'dashboard'
  | 'roles'
  | 'role-detail'
  | 'applications'
  | 'candidates'
  | 'pipeline'
  | 'marketing'
  | 'settings'
  | 'post'
  | 'publish'
  | 'publish-success';

/** Screens implemented; everything else routes to the placeholder. */
export const IMPLEMENTED_VIEWS: readonly View[] = [
  'signin',
  'dashboard',
  'post',
  'publish',
  'publish-success',
  'roles', // Jobs Posted list (2.C.1)
  'role-detail', // RoleDetail + ApplicationsReceived (2.C.1)
  'candidates', // Candidate Pool (2.C.3)
  'pipeline', // PipelineBoard (3.C.1)
  'marketing', // Marketing / syndication hub (1.17.0)
  'settings', // SettingsPage + read-only FIT config (3.C.2)
];
