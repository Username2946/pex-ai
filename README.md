# PEX.ai

PEX.ai is a public-ready AI-style website with a dark UI, chat history, image attachments, and a hosted API setup for Netlify.

## Start here

Open `START-HERE-NETLIFY.txt`. It has the full click-by-click setup.

## Files

- `index.html` - website
- `style.css` - design
- `app.js` - website logic + API call
- `logo.webp` - PEX logo
- `netlify.toml` - tells Netlify where the API function lives
- `netlify/functions/pex-chat.js` - API brain endpoint
- `START-HERE-NETLIFY.txt` - full setup instructions

## Netlify setup summary

1. Deploy the site from GitHub, not drag-and-drop, so Netlify Functions can run.
2. Add environment variable:

```text
OPENAI_API_KEY = your_api_key_here
```

3. Redeploy.
4. Website calls:

```text
/.netlify/functions/pex-chat
```

## Important

Never put the API key in `app.js`.

If no key/API is available, PEX falls back to the built-in local demo brain.
