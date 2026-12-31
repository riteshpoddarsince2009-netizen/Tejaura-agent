# Active Blockers

1. **Missing Git Repository Metadata:** `/app/applet` has no `.git` directory (`fatal: not a git repository`). Cannot create branch `feature/tejaura-final-remediation` or record a commit SHA inside this container.
2. **Missing Docker Daemon:** 11 container sandbox tests cannot execute here; Docker host required for full OS-isolation verification.
3. **Playwright Revision Mismatch:** Container caches `chromium_headless_shell-1247` / `ffmpeg-1011`, while `@playwright/test` expects `1260` / `1013`.
4. **Gemini Grounding Quota (`429`):** Ambient `GEMINI_API_KEY` hits HTTP `429` on `google_search` tool grounding; non-search inference (`gemini-2.5-flash` / `gemini-3.5-flash-lite`) works.
