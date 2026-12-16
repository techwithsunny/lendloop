import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { problemsIn } from "./check-workflows.mjs";

const folder = "n8n/workflows";
const files = readdirSync(folder).filter((name) => name.endsWith(".json"));

test("the committed workflows are clean", () => {
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) expect(problemsIn(readFileSync(`${folder}/${file}`, "utf8")), file).toEqual([]);
});

test("a planted secret or leftover export data is caught", () => {
  const clean = JSON.parse(readFileSync(`${folder}/request-notification.json`, "utf8"));
  const planted: [string, (workflow: typeof clean) => void][] = [
    ["a hex secret in a parameter", (w) => (w.nodes[0].parameters.note = "5e5af7f83ca971ba96d61bc2bdd917f9a8ed8f51b9610cf48a99572a1b74371c")],
    ["a secret inside a Code node", (w) => (w.nodes[2].parameters.jsCode += "\nconst k = 'c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LXNlY3JldC1zZWNyZXQ=';")],
    ["a credential with its data", (w) => (w.nodes[1].credentials.crypto.data = { hmacSecret: "x" })],
    ["a secret-named field", (w) => (w.nodes[1].parameters.hmacSecret = "hunter2")],
    ["a bearer token", (w) => (w.nodes[0].parameters.header = "Bearer abcdefghijklmnop1234")],
    ["a header written as a name and a value", (w) => (w.nodes[0].parameters.headers = [{ name: "Authorization", value: "Basic dXNlcjpwYXNz" }])],
    ["a secret wrapped in an expression", (w) => (w.nodes[0].parameters.headers = [{ name: "X-Api-Key", value: "={{ 'abc123' }}" }])],
    ["a short key under a snake_case name", (w) => (w.nodes[0].parameters.api_key = "abc123")],
    ["a short secret assigned in a Code node", (w) => (w.nodes[2].parameters.jsCode += "\nconst secret = 'hunter2';")],
    ["pinned test data", (w) => (w.pinData = {})],
    ["run state", (w) => (w.staticData = null)],
    ["owner details", (w) => (w.shared = [])],
    ["instance details", (w) => (w.meta = { instanceId: "x" })],
  ];
  for (const [what, plant] of planted) {
    const workflow = structuredClone(clean);
    plant(workflow);
    expect(problemsIn(JSON.stringify(workflow)), what).not.toEqual([]);
  }
  expect(problemsIn("{ not json")).toEqual(["not valid JSON"]);
});

test("a header that takes its value from the data is allowed", () => {
  const workflow = JSON.parse(readFileSync(`${folder}/request-notification.json`, "utf8"));
  workflow.nodes[0].parameters.headers = [{ name: "X-Api-Key", value: "={{ $json.key }}" }];
  expect(problemsIn(JSON.stringify(workflow))).toEqual([]);
});
