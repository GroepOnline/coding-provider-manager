import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliJs = path.join(root, "dist", "cli.js");

function runCli(...args: string[]) {
  return spawnSync(process.execPath, [cliJs, ...args], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
  });
}

describe("CLI smoke", () => {
  beforeAll(() => {
    const build = spawnSync("npm", ["run", "build"], {
      cwd: root,
      encoding: "utf8",
      shell: true,
      env: process.env,
    });
    expect(build.status, build.stderr || build.stdout).toBe(0);
    expect(fs.existsSync(cliJs)).toBe(true);
  }, 60000);

  it("prints --version", () => {
    const result = runCli("--version");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it.skipIf(process.platform === "win32")(
    "launches the exact native Pi slot without a real credential or request",
    () => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), "cpm-pi-launch-"));
      try {
        const bin = path.join(home, "bin");
        fs.mkdirSync(bin);
        const stub = path.join(bin, "pi");
        fs.writeFileSync(
          stub,
          `#!/bin/sh
if [ "$1" = "--list-models" ]; then
  printf '%s\\n' 'provider         model                 context  max-out  thinking  images'
  printf '%s\\n' 'openai-codex-work  gpt-5.6-luna        1M       128K     yes       no'
  printf '%s\\n' 'openai-codex-work  gpt-5.6-luna-fast   1M       128K     yes       no'
  exit 0
fi
if [ -n "\${PI_RESOURCE-}" ]; then printf 'PI_RESOURCE=%s\\n' "\${PI_RESOURCE}"; fi
printf '%s\\n' "$@"
`,
          { mode: 0o700 }
        );
        const env = {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          XDG_CONFIG_HOME: path.join(home, ".config"),
          OPENAI_PI_ACCOUNTS: "personal,work",
          PATH: bin + path.delimiter + process.env.PATH,
        };
        const run = (...args: string[]) =>
          spawnSync(process.execPath, [cliJs, ...args], {
            cwd: root,
            encoding: "utf8",
            env,
          });
        const args = [
          "run",
          "pi",
          "--provider",
          "openai",
          "--account",
          "openai-codex-work",
          "--model",
          "gpt-5.6-luna",
        ];
        const ok = run(...args);
        expect(ok.status, ok.stderr).toBe(0);
        expect(ok.stdout.trim().split(/\r?\n/)).toEqual([
          "--provider",
          "openai-codex-work",
          "--model",
          "gpt-5.6-luna",
        ]);
        expect(run("run", "pi", "--provider", "openai").status).not.toBe(0);
        expect(run(...args.slice(0, -1), "unknown-model").status).not.toBe(0);
        expect(run(...args.slice(0, -1), "gpt-5.6").status).not.toBe(0);
        expect(
          run(
            ...args.slice(0, -3),
            "openai-codex-unknown",
            "--model",
            "gpt-5.6-luna"
          ).status
        ).not.toBe(0);
        const keyAdd = spawnSync(
          process.execPath,
          [cliJs, "key", "add", "openai", "fixture"],
          { cwd: root, encoding: "utf8", env, input: "fixture-secret\n" }
        );
        expect(keyAdd.status, keyAdd.stderr).toBe(0);
        const config = path.join(home, ".config", "coding-provider-manager");
        fs.writeFileSync(
          path.join(config, "resources.json"),
          JSON.stringify({
            schemaVersion: 1,
            resources: [
              {
                id: "pi-resource",
                kind: "mcp",
                enabled: true,
                targets: ["pi"],
                config: { type: "remote", url: "https://example.invalid" },
                secretRefs: {
                  PI_RESOURCE: {
                    scope: "provider/openai",
                    keyAlias: "fixture",
                  },
                },
              },
            ],
          })
        );
        const resourced = run(...args);
        expect(resourced.status, resourced.stderr).toBe(0);
        expect(resourced.stdout.split(/\r?\n/)[0]).toBe(
          "PI_RESOURCE=fixture-secret"
        );
        fs.mkdirSync(path.join(config, "provider-security"), {
          recursive: true,
        });
        fs.writeFileSync(
          path.join(config, "state.json"),
          JSON.stringify({ selectedProviders: ["openai"] })
        );
        expect(run("run", "pi").status).not.toBe(0);
        fs.writeFileSync(
          path.join(config, "provider-security", "config.json"),
          JSON.stringify({ fleetMode: true })
        );
        const fleet = run(...args);
        expect(fleet.status).not.toBe(0);
        expect(fleet.stderr + fleet.stdout).toMatch(/Fleet mode/);
      } finally {
        fs.rmSync(home, { recursive: true, force: true });
      }
    },
    30000
  );

  it("prints agent manifest JSON", () => {
    const result = runCli("agent", "manifest");
    expect(result.status, result.stderr).toBe(0);
    const manifest = JSON.parse(result.stdout) as {
      protocol?: string;
      agentCompatible?: boolean;
      methods?: string[];
    };
    expect(manifest).toMatchObject({
      agentCompatible: true,
      interactiveRequired: false,
      secretsReturned: false,
    });
    expect(Array.isArray(manifest.methods)).toBe(true);
    expect(manifest.methods!.length).toBeGreaterThan(0);
  });
});
