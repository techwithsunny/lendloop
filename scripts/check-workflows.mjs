// Checks the n8n workflow files before they are committed: nothing but the workflow itself, and
// nothing that looks like a secret. Run by `pnpm test`. It is a net under the real rule, which
// is that secrets only ever go into n8n credentials. It can't recognise every secret.
//   node scripts/check-workflows.mjs [folder]
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Keys an n8n export can carry that don't belong in a repo: test data, run state, owner details.
const UNWANTED_KEYS = ["pinData", "staticData", "shared", "meta"];
// Names that hold a secret, compared with _ and - taken out, so api_key and x-api-key match.
const SECRET_KEYS = /secret|password|passwd|passphrase|privatekey|apikey|token|authorization|cookie/i;
const isSecretName = (name) => SECRET_KEYS.test(name.replace(/[_-]/g, ""));
// Values that look like one: a long run of hex or base64, a private key, a known token prefix.
const SECRET_VALUES = [
  /\b[0-9a-f]{32,}\b/i,
  /\b[A-Za-z0-9+/_-]{40,}={0,2}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(sk|pk|whsec)_(live|test)_[A-Za-z0-9]+/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/,
  /\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/,
  // A quoted value given to something named like a secret, as in a Code node: apiKey = "abc".
  /(secret|password|passwd|token|api[_-]?key)\w*["']?\s*[:=]\s*["'`][^"'`]+["'`]/i,
];

// Returns a list of problems in one workflow file's text. Empty means clean.
export function problemsIn(text) {
  let workflow;
  try {
    workflow = JSON.parse(text);
  } catch {
    return ["not valid JSON"];
  }
  const problems = [];
  const visit = (value, path) => {
    if (typeof value === "string") {
      // A Code node's script is long text by nature. It is still checked line by line.
      for (const line of value.split("\n")) {
        if (SECRET_VALUES.some((pattern) => pattern.test(line))) {
          problems.push(`${path}: looks like a secret`);
          break;
        }
      }
      return;
    }
    if (value === null || typeof value !== "object") return;
    // n8n writes a header or a field as { name, value }. A fixed value under a secret's name is
    // a secret. A value that starts with "=" is an expression, and is let through only if it
    // has no quoted text in it, since that could be the secret again.
    if (typeof value.name === "string" && isSecretName(value.name) &&
        typeof value.value === "string" && value.value !== "" && !/^=[^'"`]*$/.test(value.value)) {
      problems.push(`${path}: a secret must not be stored in the workflow`);
    }
    for (const [key, child] of Object.entries(value)) {
      const here = `${path}.${key}`;
      if (UNWANTED_KEYS.includes(key)) problems.push(`${here}: remove this key`);
      // A credential is named, never included: { id, name } and nothing else.
      if (path.endsWith(".credentials")) {
        const extra = Object.keys(child ?? {}).filter((name) => name !== "id" && name !== "name");
        if (extra.length > 0) problems.push(`${here}: a credential may only have id and name`);
      } else if (isSecretName(key) && typeof child === "string" && child !== "") {
        problems.push(`${here}: a secret must not be stored in the workflow`);
      }
      visit(child, here);
    }
  };
  visit(workflow, "$");
  return problems;
}

// Run as a script: check every .json file in the folder.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2] ?? "n8n/workflows";
  let failed = false;
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".json"))) {
    const problems = problemsIn(readFileSync(join(folder, file), "utf8"));
    for (const problem of problems) console.error(`${file}: ${problem}`);
    if (problems.length > 0) failed = true;
    else console.log(`${file}: ok`);
  }
  process.exit(failed ? 1 : 0);
}
