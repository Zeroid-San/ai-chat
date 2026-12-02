# StarAI

A fast, single-file AI chat. One shared API key, set by the admin — visitors just open the page and chat.

- **120+ providers** — OpenAI, Anthropic, Google Gemini, xAI, Mistral, Cohere, DeepSeek, Groq, OpenRouter, Together AI, Ollama, and many more
- **Model dropdown** for every provider, with a live “load models” button
- **No build step, no dependencies** — one `index.html`
- **Dark neon UI**, responsive on mobile
- **Credits: Shekhar Gnawali**

## Live site

Open the GitHub Pages URL for this repository.

## Set the shared API key

1. Open the site and click the ⚙ button.
2. Enter the admin passcode.
3. Pick a provider, paste its API key, and save.
4. Click **Download site with this key (for sharing)**.
5. Replace `index.html` in this repository with the downloaded file and commit.

That last step matters: browser storage is private to each visitor, so a key saved only in the admin panel works for you, not for everyone. Baking it into the downloaded file is what makes one shared key work for all visitors.

## Security

A static site cannot hide an API key. Anyone can view the page source. Use a restricted key with a strict spending limit, or put a small server-side proxy in front of the provider. Never publish a key with access to sensitive accounts or billing.

## Run locally

Open `index.html` in any modern browser. No server is required.

## Credits

Built by **Shekhar Gnawali**.
