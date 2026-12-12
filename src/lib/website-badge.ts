// The HTML a vendor pastes into their own website: a plain followed link to
// their Evntly profile. Inline styles only, so it looks the same on Wix,
// Squarespace or WordPress without any script or image from Evntly. The
// coral is a shade darker than --primary so white text passes WCAG AA.
// profileUrl is built by us from SITE_URL and the listing id, never typed in.
export function websiteBadgeHtml(profileUrl: string) {
  const href = profileUrl.replace(/[^A-Za-z0-9:/._-]/g, "");
  return (
    `<a href="${href}" target="_blank" rel="noopener" ` +
    `style="display:inline-block;padding:8px 14px;border-radius:999px;background:#c94a33;color:#fff;` +
    `font:600 14px/1.2 system-ui,sans-serif;text-decoration:none">Find us on Evntly</a>`
  );
}
