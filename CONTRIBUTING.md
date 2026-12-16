# Contributing
- Inspect before editing; keep changes inside one package where possible (`packages/*`), native code in `native/macos`.
- Strict TypeScript (`npm run typecheck`), tests for every behaviour change (`npm test`). Live E2E (`RUN_LIVE=1`) before touching input, safety or voice paths.
- Every action must go through `ActionExecutor` (validate → approve → execute → observe). Never add a code path that posts input around it.
- Never commit screenshots of real screens, recordings, audit logs, or keys. Test artefacts go to `/tmp`.
- Don't copy code from reference repos without carrying their licence notices (see `docs/reverse-engineering/github-comparison.md`).
