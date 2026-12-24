export const MINIMUM_PI_VERSION = "1.8.0";
export const UNSUPPORTED_PI = `unsupported-pi-version-requires-at-least-${MINIMUM_PI_VERSION}`;

/** Admit stable releases at or above the documented minimum; Pi owns its peers. */
export function piVersionDiagnostic(version: unknown): string | undefined {
  const match =
    typeof version === "string" &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[\da-zA-Z.-]+)?$/.exec(
      version,
    );
  if (match) {
    const minimum = MINIMUM_PI_VERSION.split(".").map(Number);
    const actual = match.slice(1, 4).map(Number);
    const difference = actual.findIndex((part, index) => part !== minimum[index]);
    if (difference === -1 || actual[difference] > minimum[difference]) return undefined;
  }
  return UNSUPPORTED_PI;
}
