// The site's own web address, for links in emails (e.g. "View and pay").
// APP_URL can override it; on Vercel the production address is known automatically.
export function appUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return "http://localhost:3000";
}

export const payLink = (token: string) => `${appUrl()}/pay/${token}`;
