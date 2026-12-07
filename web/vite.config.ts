import adapter from "@sveltejs/adapter-static"
import { sveltekit } from "@sveltejs/kit/vite"
import { defineConfig } from "vite"

// Single-page app: the toolkit's own Node server (src/web/server.ts, `session-prompts web`)
// serves build/ and /api. In development run the server on 4780 and `npm run dev`; vite proxies /api.
//
// TypeScript here is pinned to 6.0.3 (not the root's 7.x): @sveltejs/kit 3.5 peers
// typescript "^6 || ^7.1" and 7.0.2 is the newest 7.x release, so 6.x is the newest that satisfies it.
//
// CSP: the server sets `script-src 'self'` plus sha256 hashes it computes from the inline
// scripts of build/index.html (SvelteKit's bootstrap and the theme script in app.html), so
// no 'unsafe-inline' is needed. No inline style attributes are emitted (style-src 'self').
export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter({ pages: "build", assets: "build", fallback: "index.html", strict: true }),
    }),
  ],
  server: { proxy: { "/api": process.env.SESSION_PROMPTS_API ?? "http://127.0.0.1:4780" } },
})
