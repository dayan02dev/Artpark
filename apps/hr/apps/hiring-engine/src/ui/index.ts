/**
 * UI barrel for the Hiring Engine.
 *
 * The ARTPARK OS primitives come from @artpark/ui (Button, Badge, Eyebrow, form fields, tokens).
 * This barrel re-exports them alongside the Hiring-Engine-local pieces @artpark/ui does not ship
 * (FLAGGED for promotion): the Lucide icon subset, the StatusBadge status vocabulary, and the enum
 * label layer. The `.toggle` / `.sidebar-item` / `.publishing` CSS gaps live in `src/index.css`.
 */
// From @artpark/ui (the shared design system).
export {
  Button,
  Badge,
  Eyebrow,
  FieldLabel,
  TextInput,
  SelectField,
  TextAreaField,
  ProfileDetail,
  cn,
} from '@artpark/ui';
export type {
  ButtonProps,
  ButtonVariant,
  ButtonSize,
  BadgeProps,
  ToneName,
  ProfileDetailData,
} from '@artpark/ui';

// Local gaps (flagged for promotion to @artpark/ui).
export { StatusBadge, STATUS_META } from './StatusBadge.js';
export * from './Icon.js';
export * from './labels.js';
