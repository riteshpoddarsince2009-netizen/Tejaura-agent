# TEJAURA — Active Blockers

1. **Missing `.git` Directory (`BLOCKED`):** Cannot create/switch `feature/tejaura-complete-remediation`, inspect commit SHAs, or push to GitHub inside `/app/applet`. Use commands in `CI_TESTING_GUIDE.md` locally.
2. **Docker Unavailable (`BLOCKED`):** 13 container sandbox tests skipped in this container.
3. **Playwright Revision Mismatch (`BLOCKED`):** Container cache holds Chromium `1247` / `ffmpeg-1011` instead of `1260` / `1013`. Both E2E suites are wired in `.github/workflows/phase-2-3-qa.yml`.
4. **No Live Local GPU Runtime (`BLOCKED`):** AirLLM/Ollama/vLLM GPU inference not testable in this container.
