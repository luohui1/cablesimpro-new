# Main CableSimPro account integration

The main engineering workbench now has a **我的** entry in the existing sidebar. It is a user-facing client of the same Control Plane used by the separate administrator dashboard; it does not create a second account database or a second quota ledger.

## Main-host environment

Copy `main-app.env.example` into the environment used to start the main CableSimPro backend and set the real values. These variables belong to the **main application host**, not the Control Plane API container:

- `CABLESIM_CONTROL_PLANE_URL`: public API gateway URL. With the supplied Control Center Nginx deployment, use `https://control.example.com/api`.
- `CABLESIM_OIDC_ISSUER`, `CABLESIM_OIDC_CLIENT_ID`, `CABLESIM_OIDC_AUDIENCE`: same identity provider and access-token audience configured for the Control Plane.
- `CABLESIM_OIDC_REDIRECT_URI`: exact browser origin plus `/auth/callback`. It must be registered at the IdP. For Vite development the origin is normally `http://127.0.0.1:5173`; for the packaged/local host use the actual origin, for example `http://127.0.0.1:8040`.

## Identity provider application

Create a public SPA/native-loopback OIDC client:
1. Enable Authorization Code flow with PKCE S256. Do not configure or embed a client secret in CableSimPro.
2. Register the main workbench redirect URI and the separate Control Center redirect URI.
3. Allow the `openid profile email offline_access` scopes and configure refresh-token rotation if the provider supports it.
4. Issue a JWT access token whose audience matches `CABLESIM_OIDC_AUDIENCE`, and whose claims include the verified email required by the Control Plane.
5. Allow the main workbench origin to read OIDC discovery metadata and exchange authorization/refresh tokens.

The main workbench stores tokens only in the current browser session. Its local backend exposes a narrow same-origin account bridge, forwards the bearer token to the configured Control Plane, and allowlists the user-facing account endpoints. It never forwards provider API keys or stores account passwords.

## User experience

- Sidebar **我的** opens the main-app account page.
- Accounts are created by an administrator; users sign in through the organization's OIDC provider. Self-signup is disabled.
- The account page reads the user's identity and organization membership, lets the user select an organization, and displays AI request/input/output quotas, HPC CPU/GPU/memory quota accounts, storage quota, recent user tasks and real Slurm integration status.
- Organization invitations can be accepted from the account settings tab.
- Theme, local AI model and local compute-location preferences continue to use the existing main-app settings page.
- Quotas are currently organization-shared balances. The UI labels them as current-organization resources and does not imply per-user quota isolation.
- GPU, memory and storage account rows are displayed only when the server has provisioned those accounts; they are not claimed as metered until their scheduler accounting adapters are implemented.

## Verification boundary

The main app can display the account page before the cloud service is configured; it then shows a clear setup state rather than fake login or quota data. Live login requires the operator's OIDC app and public Control Plane URL. Live quota/task values come from the shared Control Plane database and are not seeded in the main app.
