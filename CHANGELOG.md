# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/).
Releases use [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **Breaking change.** Upgrade Pi to 1.8.0 or newer before updating pi-cachewise-compact. Pi now restores session state after a failed write. Your existing settings still work.
- Let Pi set the summary output limit even with a zero compaction reserve. The summary markers count toward that limit. Mixed split turns still use one optimized request.

### Fixed

- Respect Pi’s Block images setting if it changes before or during compaction. Images in retained history can stay in place without being sent to the summarizer.
- Keep `/compact-native` effective when an observer changes the session title or adds an audit entry. Cancel the invocation if its source conversation changes.
- Finish `/compact-native` even if Pi cannot save operation status. Report the result separately from the write failure.
- Check that the provider receives the saved summary, retained history, question and coding tools. Reject incomplete foreground and continuation responses in the live check.
- Discard worker console output in the live cache-reuse check, including when private diagnostics are enabled.
- Read settings from Pi’s agent directory for Windows shell paths. See the README for recovery steps if the directory changed.
- Mark impossible token counts, cache reads longer than the foreground input and unexplained model changes as unverified. Measured reuse below the threshold still fails the live check.
- Explain why optimized compaction fell back in the notice and saved status. A local rejection no longer appears as a discarded inference request.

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
