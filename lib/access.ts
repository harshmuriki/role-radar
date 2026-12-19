export function accessDeniedMessage(email: string): string {
  return `${email} is not approved for Role Radar.`;
}

const POCKET_ID_URL = "https://id.harshmuriki.com";
/** Role Radar's (public) OIDC client id in Pocket ID; its logout callback allows this origin. */
const POCKET_ID_CLIENT_ID = "e89b7940-faad-4af1-9b74-b19fb4ff03e6";

/** Ends the Pocket ID session too, so "Sign out" doesn't silently sign the next person back in. Role Radar's client registers this origin as its logout callback. */
export function pocketIdLogoutUrl(origin: string): string {
  const params = new URLSearchParams({ client_id: POCKET_ID_CLIENT_ID, post_logout_redirect_uri: origin });
  return `${POCKET_ID_URL}/api/oidc/end-session?${params}`;
}
