# Support Pi 1.8.0 and newer

Pin the development SDK to Pi 1.8.0. Support stable releases from 1.8.0 onward. Pi 1.8.0 restores session state when an append fails. Earlier versions could leave later messages pointing to an entry that never reached disk. Require users to upgrade Pi before updating pi-cachewise-compact.

Keep the host packages as wildcard (`"*"`) peer dependencies and exclude them from the archive, as the Pi package guide requires. Use the same minimum in documentation, any runtime checks and the live checker's prerequisites. Verify compatibility with real Pi sessions and provider adapters. When raising the minimum, update this decision, the checks, documentation and tests together.

## History

An exact Pi 1.0.2 check in the former comparison script rejected newer installations. The project moved to a minimum version and raised it to 1.1.0 on 2026-10-22. That development install needed an override because `pi-codemode` 1.4.0 removed an export required by Pi 1.1.0. Pi 1.8.0 pins `pi-codemode` to 1.8.0 itself.
