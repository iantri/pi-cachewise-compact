# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/).
Releases use [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-24

### Changed

- **Breaking change.** Upgrade Pi to 1.8.0 or newer before updating pi-cachewise-compact. We raised the minimum from 1.1.0 because Pi 1.8.0 restores session state after a failed write.
- Pi now sets the output limit for optimized summaries based on the model and available context. Using the compaction reserve to set this limit could shorten summaries or cause unnecessary fallback to native compaction. A zero reserve could leave no room for a summary.

### Fixed

- Respect changes to Pi’s **Block images** setting before and during compaction, including retries.
- Prevent session title changes and audit entries from overriding `/compact-native`.
- Finish `/compact-native` even if Pi cannot save the operation status.
- Explain native fallback in notices and saved status. Stop counting local rejections as inference attempts.
- Use Pi’s settings directory for Windows shell paths. See [Recover settings on Windows](https://github.com/iantri/pi-cachewise-compact#recover-settings-on-windows) if your selections are missing.
- Reject unreliable cache evidence and incomplete continuations in the live check. Exclude console output and redact echoed credentials in diagnostics.

## [0.2.1] - 2026-12-05

### Fixed

- Keep cache-preserving compaction eligible when Pi notes that truncated `!` output has no saved file. Match the running Pi version's token estimate for hidden `!!` output.

## [0.2.0] - 2026-10-23

### Changed

- Move the npm package to `@iantri/pi-cachewise-compact`. Existing users must remove `npm:pi-cachewise-compact` and install `npm:@iantri/pi-cachewise-compact`, then reload or restart Pi. Saved settings, commands, and compaction behavior are unchanged.

## [0.1.0] - 2026-10-23

### Added

- Initial release of cache-preserving compaction for Pi 1.1.0 or newer and Node.js 22.19.0 or newer.
- Support for OpenAI-compatible Chat Completions and Anthropic Messages, with compatibility limited to tested configurations.
- Provider selection, persistent enablement settings, operation status, and an invocation-local native compaction command.
- Native fallback when a request cannot preserve the conversation prefix or a summary fails validation.
- One checkpoint with focused continuation context when discarded history includes both completed turns and a split-turn prefix.
- Local integration tests and a live cache-reuse checker with fictional histories and private configuration and results.
- Installation, update, removal, and local reasoning-model cache guidance.
