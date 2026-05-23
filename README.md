# FrameLab

FrameLab is a developer tool for testing iframe embeds, inspecting CSP headers, and debugging `frame-ancestors` directives. It runs entirely in the browser — no server, no database, no authentication.

## Features

- **URL builder** with query param editor and common embed param chips
- **Live iframe preview** with device width presets, height controls, and scrolling options
- **Header inspector** with direct CORS fetch and allorigins.win fallback
- **CSP analysis** for `frame-ancestors` and `X-Frame-Options` verdicts
- **Load history** with favicons, persisted to localStorage (max 50 entries)
- **Presets** to save and reload test configurations
- **Notes** with auto-save and exportable test reports
- **Deep links** for sharing test setups via URL
- **Dark/light mode** with theme persistence

## Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/yourname/framelab)

1. Push this repository to GitHub
2. Import the project in [Vercel](https://vercel.com)
3. Deploy — no environment variables required

## Deploy to GitHub Pages

1. In `next.config.js`, add `basePath: '/your-repo-name'` and `assetPrefix: '/your-repo-name/'` if deploying to a project page (not a user/org root site)
2. Run `npm run build` — output is written to the `out/` directory
3. Push the `out/` folder contents to the `gh-pages` branch (or use a GitHub Action to deploy `out/`)
4. Enable GitHub Pages in repository settings, pointing to the `gh-pages` branch

## Local Development

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## How to Use

1. Enter the target URL in the left panel (protocol is added automatically if missing)
2. Add query params manually or click common embed chips (`embed=true`, etc.)
3. Configure iframe height, scrolling, and border settings
4. Click **Load iframe** to preview the embed in the center panel
5. Click **Fetch Headers** in the Inspector to analyze CSP and framing headers

## Why Headers Sometimes Cannot Be Fetched

Browsers enforce the Same-Origin Policy for security. When FrameLab requests headers from a different domain, the browser only exposes those headers if the target server sends `Access-Control-Allow-Origin` allowing your origin. Most production sites do not permit this for arbitrary clients, so header fetching often fails even though the iframe itself loads fine. When that happens, use the manual DevTools guide in the Inspector panel to read response headers from the Network tab.

## Testing Checklist

### Verify CSP header is set

1. Load the target URL in FrameLab
2. Open DevTools → Network tab
3. Reload the iframe (↺)
4. Select the document request and check Response Headers for `content-security-policy`

### Test an authorized domain

1. Find a site whose CSP includes your domain in `frame-ancestors`
2. Load it in FrameLab — the iframe should render the full page
3. Confirm the CSP Analysis card shows an allowed verdict

### Test an unauthorized domain

1. Load a site with `frame-ancestors 'none'` or `X-Frame-Options: DENY`
2. The iframe may show a blank page or browser error frame
3. CSP Analysis should show blocked/restricted verdicts when headers are available

### Test embed params hide chrome

1. Add `embed=true` or similar params via chips
2. Load the iframe and compare against the non-embed URL
3. Note differences in header/footer visibility in your Notes tab

## Privacy

100% client-side. No data leaves your browser. History, presets, notes, and theme preferences are stored in your localStorage only.

## License

MIT
