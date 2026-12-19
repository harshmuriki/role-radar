import { describe, expect, it } from "vitest";
import { accessDeniedMessage, pocketIdLogoutUrl } from "./access";

describe("accessDeniedMessage", () => {
  it("identifies a signed-in email that is not on the allowlist", () => {
    expect(accessDeniedMessage("blocked@example.com")).toBe(
      "blocked@example.com is not approved for Role Radar.",
    );
  });
});

describe("pocketIdLogoutUrl", () => {
  it("sends the user back to the dashboard after Pocket ID signs them out", () => {
    const url = new URL(pocketIdLogoutUrl("https://roleradar.harshmuriki.com"));
    expect(url.origin + url.pathname).toBe("https://id.harshmuriki.com/api/oidc/end-session");
    expect(url.searchParams.get("post_logout_redirect_uri")).toBe("https://roleradar.harshmuriki.com");
    expect(url.searchParams.get("client_id")).toBeTruthy();
  });
});
