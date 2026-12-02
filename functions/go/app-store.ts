// /go/app-store?ct=<campaign>&src=<page>
// Every Vault CTA goes through here so App Store Connect attributes installs
// per guide (campaign token `ct` + provider token `pt`) without any analytics
// on the website. The app is live, so this always redirects straight to the
// App Store page.

const APP_ID = "6824915908";
const PROVIDER_TOKEN = "128916850";

export const onRequestGet: PagesFunction = async ({ request }) => {
  const url = new URL(request.url);
  // Apple allows up to 40 characters for a campaign token.
  const ct = (url.searchParams.get("ct") || "web_unknown").replace(/[^a-z0-9_]/gi, "").slice(0, 40);

  const target = `https://apps.apple.com/app/apple-store/id${APP_ID}?pt=${PROVIDER_TOKEN}&ct=${ct}&mt=8`;
  return new Response(null, {
    status: 302,
    headers: { Location: target, "Cache-Control": "no-store" },
  });
};
