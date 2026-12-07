/**
 * Minimal ambient types for Google Identity Services (the `accounts.google.com/gsi/client` global),
 * loaded at runtime by GoogleSignInButton. Only the surface we call is declared — not the full SDK.
 */
interface GsiIdConfiguration {
  client_id: string;
  callback: (response: { credential?: string }) => void;
}

interface GsiButtonOptions {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  width?: number;
}

interface GsiIdApi {
  initialize: (config: GsiIdConfiguration) => void;
  renderButton: (parent: HTMLElement, options: GsiButtonOptions) => void;
  prompt: () => void;
}

interface Window {
  google?: {
    accounts?: {
      id?: GsiIdApi;
    };
  };
}
