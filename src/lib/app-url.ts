// The site's own web address, for links in emails (e.g. "View and pay").
// APP_URL can override it; on Render and Vercel the address is known automatically.
// Use this, not the address of the incoming request: behind a hosting service
// the app sees its own inside address (localhost), not the public one.
export function appUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://localhost:3000";
}

export const payLink = (token: string) => `${appUrl()}/pay/${token}`;
export const signLink = (token: string) => `${appUrl()}/sign/${token}`;

/** On the test site, links in emails and texts only open on this computer. */
export const linksAreLocal = () => /^https?:\/\/(localhost|127\.)/.test(appUrl());
