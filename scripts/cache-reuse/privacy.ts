import { readFile } from "node:fs/promises";

const metric =
  /^(?:input|output|prompt|completion|cached|cache_write|cache_read_input|cache_creation_input|max|max_completion|budget)_tokens$/;
const credentialHeader = /auth|cookie|key|token|secret|signature|password|credential/i;
const sensitive =
  /api.?key|authorization|cookie|password|secret|token|credential|(?:^|\/)(?:key|access|refresh)$/i;

// Only these report values come from free-form configuration or a provider.
// A header value like "1" must never alter Pi versions, hashes or outcome codes.
const externalReportFields = new Set([
  "provider", "model", "responseModel", "activeTools", "extensions",
  "sdkDir", "modelsPath", "credentialSource", "sourceRoot",
]);

/** Capture only inside the disposable worker. Never capture headers or serialize raw errors. */
export class PrivateCapture {
  private secrets = new Set<string>();
  private configuredHeaders = new Set<string>();
  private shortHeaderValues = new Set<string>();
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
  private addHeader(name: string, value: string) {
    // Short custom flags like "on" may occur inside ordinary words. Match
    // those as whole values. Always redact known credentials as substrings.
    if (!credentialHeader.test(name) && /^\w{1,4}$/.test(value))
      this.shortHeaderValues.add(value);
    else this.add(value);
    if (/^Bearer /i.test(value)) this.add(value.slice(7));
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
    if (header && typeof value === "string") this.addHeader(header, value);
    else if (typeof value === "string" && sensitive.test(key)) this.add(value);
    else if (value && typeof value === "object")
      for (const [name, child] of Object.entries(value))
        this.collect(child, `${key}/${name}`);
  }
  headers(headers: Headers) {
    for (const [key, value] of headers)
      if (this.configuredHeaders.has(key.toLowerCase()) || credentialHeader.test(key))
        this.addHeader(key, value);
  }
  async credentials(path?: string) {
    if (!path) return;
    try {
      this.collect(JSON.parse(await readFile(path, "utf8")));
    } catch {
      /* Resolution errors are handled by Pi, without printing them. */
    }
  }
  serialize(value: unknown, kind: "report" | "diagnostics") {
    const secrets = [...this.secrets].sort((a, b) => b.length - a.length);
    // Dots and hyphens between words are part of an identifier such as model-4.1.
    const flags = [...this.shortHeaderValues].map((flag) =>
      new RegExp(`(?<!\\w[.-])\\b${flag}\\b(?![.-]\\w)`, "g"),
    );
    const scrub = (text: string) => {
      for (const secret of secrets) text = text.replaceAll(secret, "[redacted]");
      for (const flag of flags) text = text.replace(flag, "[redacted]");
      return text;
    };
    const clean = (item: unknown, external: boolean): unknown => {
      if (typeof item === "string") return external ? scrub(item) : item;
      if (Array.isArray(item)) return item.map((child) => clean(child, external));
      if (!item || typeof item !== "object") return item;
      return Object.fromEntries(Object.entries(item).map(([key, child]) => {
        const untrusted = external || externalReportFields.has(key) ||
          (key === "candidate" && typeof child === "string");
        const name = external ? scrub(key) : key;
        const hide = sensitive.test(key) && !metric.test(key) &&
          key !== "credentialSource" && !/Tokens|tokenizer|cacheRead|cacheWrite/.test(key);
        return [name, hide ? "[redacted]" : clean(child, untrusted)];
      }));
    };
    return JSON.stringify(clean(value, kind === "diagnostics"), null, 2) + "\n";
  }
}
