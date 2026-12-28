# Third-party notices

Litecode is an independent, clean-room implementation. It does **not** include source code, UI assets, or branding from Multica (`multica-ai/multica`).

Its desktop + local daemon architecture (Tauri 2 shell, compiled Bun/TypeScript daemon sidecar, local token-authenticated WebSocket, CLI provider adapters) was inspired by and references the design of **litebuddy**:

- Project: https://github.com/warm3snow/litebuddy
- Copyright (c) 2026 warm3snow
- License: MIT

```
MIT License

Copyright (c) 2026 warm3snow

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Litecode also depends on open-source packages listed in `daemon/package.json`, `app/package.json`, and `app/src-tauri/Cargo.lock`; each retains its own license.
