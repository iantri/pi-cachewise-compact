import { readFile } from "node:fs/promises";

const metric =
  /^(?:input|output|prompt|completion|cached|cache_write|cache_read_input|cache_creation_input|max|max_completion|budget)_tokens$/;
const sensitive =
  /api.?key|authorization|cookie|password|secret|token|credential|(?:^|\/)(?:key|access|refresh)$/i;
/** Capture only inside the disposable worker. Never capture headers or serialize raw errors. */
export class PrivateCapture {
  private secrets = new Set<string>();
  private configuredHeaders = new Set<string>();
  constructor() {
    for (const [key, value] of Object.entries(process.env))
      if (sensitive.test(key) && value) this.add(value);
  }
  private add(value: string) {
    if (value) {
      this.secrets.add(value);
      this.secrets.add(encodeURIComponent(value));
      this.secrets.add(JSON.stringify(value).slice(1, -1));
    }
  }
  url(value: string) {
    try {
      const url = new URL(value);
      this.add(url.username);
      this.add(url.password);
      for (const secret of url.searchParams.values()) this.add(secret);
    } catch {
      /* Ordinary text is not a URL. */
    }
  }
  collect(value: unknown, key = "") {
    if (typeof value === "string" && /^https?:\/\//i.test(value))
      this.url(value);
    // Custom authentication headers need not contain "key" or "auth".
    // Record the name too, since Pi may resolve its value at request time.
    const header = /\/headers\/([^/]+)$/i.exec(key)?.[1];
    if (header) this.configuredHeaders.add(header.toLowerCase());
    if (typeof value === "string" && (header || sensitive.test(key))) this.add(value);
    else if (value && typeof value === "object")
      for (const [name, child] of Object.entries(value))
        this.collect(child, `${key}/${name}`);
  }
  headers(headers: Headers) {
    for (const [key, value] of headers)
      if (this.configuredHeaders.has(key.toLowerCase()) || /auth|cookie|key|token|secret|signature/i.test(key)) {
        this.add(value);
        if (/^Bearer /i.test(value)) this.add(value.slice(7));
      }
  }
  async credentials(path?: string) {
    if (!path) return;
    try {
      this.collect(JSON.parse(await readFile(path, "utf8")));
    } catch {
      /* Resolution errors are handled by Pi, without printing them. */
    }
  }
  serialize(value: unknown) {
    const secrets = [...this.secrets].sort((a, b) => b.length - a.length);
    const scrub = (text: string) =>
      secrets.reduce(
        (result, secret) => result.split(secret).join("[redacted]"),
        text,
      );
    const clean = (item: unknown): unknown => {
      if (typeof item === "string") return scrub(item);
      if (Array.isArray(item)) return item.map(clean);
      if (item && typeof item === "object")
        return Object.fromEntries(
          Object.entries(item).map(([key, child]) => [
            scrub(key),
            sensitive.test(key) &&
            !metric.test(key) &&
            key !== "credentialSource" &&
            !/Tokens$|tokenizer$|Tokens|cacheRead|cacheWrite/.test(key)
              ? "[redacted]"
              : clean(child),
          ]),
        );
      return item;
    };
    return JSON.stringify(clean(value), null, 2) + "\n";
  }
}
