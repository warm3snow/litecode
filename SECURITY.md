# Security policy

## Scope and threat model

Litecode is a single-user, local-first desktop app. It is not a multi-tenant service, and it does not expose a remote API.

Local boundaries:

- The daemon listens only on `127.0.0.1` with a random port.
- Every API/WebSocket request requires a random per-launch token (`X-Litecode-Token`, `Authorization: Bearer`, or `?token=` only on read-only media/event endpoints).
- Browser origins are restricted to the Tauri webview and local Vite dev servers; other origins receive `403`.
- Request bodies are limited (1 MB JSON, 10 MB per image, 12 MB multipart ceiling).
- Workspace file browsing and previews are confined to the project workspace (path traversal and symlink escapes are rejected); raw file serving uses `X-Content-Type-Options: nosniff`.
- The Tauri webview runs with a Content Security Policy restricting scripts to the app origin and connections to the local daemon.
- The app is single-instance; a second launch focuses the existing window.
- The daemon shuts down if its parent shell process disappears.

Update integrity:

- The updater downloads release packages from GitHub Releases over HTTPS and requires the GitHub-reported SHA-256 digest (release API or release asset listing) for HTTP(S) packages before installing. A missing or mismatched digest aborts the update.
- The release endpoint override is available only in debug builds.

Known limitations:

- Release builds are ad-hoc signed on macOS and not notarized; code signing/notarization keys are not yet part of the release pipeline.
- `open_path` and `run_in_terminal` are privileged shell commands invoked by the trusted webview; keep their inputs constrained when adding new call sites.
- Third-party AI runtimes and custom commands execute with the user's permissions and may make their own network requests; review the tools you install and sign in to.

## Reporting a vulnerability

Please report security issues privately using GitHub's **Security → Report a vulnerability** advisory flow on the repository (`warm3snow/litecode`). Include reproduction steps, affected version/platform, and impact. Do not open a public issue for exploitable vulnerabilities.

We aim to acknowledge reports within a few days and will coordinate a fix and disclosure timeline with the reporter.
