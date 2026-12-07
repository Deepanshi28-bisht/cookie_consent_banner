# Cookie Consent Banner

A CookieYes-style cookie consent banner. Each site's cookie categories come from the Auth Service public API, looked up by the site's Site ID; banner text, per-category cookie lists and fallback categories come from a local `config.json` file.

## Installation

Copy your Site ID from the Auth Service dashboard and add this tag anywhere in your site's HTML (the `<head>` or before `</body>`):

```html
<script
  src="https://cookieconsentbanner.netlify.app/src/consent-widget.js"
  data-site-id="YOUR_SITE_ID"
  data-api="https://YOUR-AUTH-SERVICE-DOMAIN">
</script>
```

- `data-site-id` — your Site ID from the dashboard (for example `aB3xK9_qLm2p`).
- `data-api` — the Auth Service base URL (`http://localhost:5000` in development). It can be left out once `DEFAULT_API_BASE` in `src/consent-widget.js` is set to the production URL.

The script automatically loads its own stylesheet and `config.json` from the same folder it's served from.

## Where the categories come from

On page load the banner calls `GET {data-api}/api/public/categories/{data-site-id}` (no credentials) and renders the categories it returns, sorted by `order`, using the owner's `label` and `description`. `necessary` is always on and locked. The cookie list shown under each category is taken from `config.json`, matched by key.

If `data-site-id` is missing, the id is unknown (404), or the request fails, the banner falls back to the categories in `config.json` and logs a `[consent-widget]` warning in the console, so a banner always appears.

### Testing locally

1. Start the Auth Service on port 5000, log in to the dashboard and copy your Site ID.
2. Check the API: `curl http://localhost:5000/api/public/categories/YOUR_ID`
3. Put your id in `demo/index.html` (`data-site-id`), serve the repo with any static server (for example `npx serve .`) and open `/demo/`.
4. In the Network tab, confirm the `/api/public/categories/…` request returns 200.
5. Change a category label in the dashboard, clear the `cc_consent` cookie, reload, and confirm the popup shows the new label.

## Customising banner text and fallback categories

Category labels and descriptions are edited in the Auth Service dashboard. Edit `src/config.json` for everything else:

- `banner.title`, `banner.message`, `banner.privacyPolicyUrl`, `banner.privacyPolicyText` — control the first-visit banner's text and link.
- `categories` — an array of cookie categories (Necessary, Functional, Analytics, Performance, Advertisement by default). Each category has:
  - `id` — a short internal key (used to store the visitor's choice)
  - `name`, `description` — shown in the Customise popup
  - `required` — set `true` only for categories that must always stay on (e.g. Necessary); these can't be toggled off
  - `cookies` — a list of `{ name, duration, description }` shown when a category is expanded

No code changes are needed to add, remove, or edit a category — the banner and popup render entirely from this file.

## How visitor choices are stored

The visitor's choice is saved as a single cookie (1-year expiry). Once saved, the banner won't show again — a small floating icon appears instead, which reopens the preferences popup at any time so the visitor can change their mind.

## Known limitations (not yet implemented)

- **Script blocking:** the planned mechanism for blocking tracking scripts (e.g. Google Analytics) until a category is allowed — via tagging scripts as `<script type="text/plain" data-category="analytics">` — has not been built yet. Currently, saving a consent choice only stores the preference; it does not yet start/stop any tracking scripts.
