# test.just — test runner and coverage

TEST_RULES := '''
[
  {
    "packages": "src/sdk/*",
    "pattern": "src/sdk/**/src/entities/*.test.ts",
    "engine": "deno",
    "cwd": "{root}",
    "command": ["deno", "test", "--allow-all", "{package}"]
  },
  {
    "packages": "src/sdk/*",
    "pattern": "src/sdk/*/src/*.test.ts",
    "engine": "deno",
    "cwd": "{root}",
    "command": ["deno", "test", "--allow-all", "{package}"]
  },
  {
    "packages": "src/sdk/*",
    "pattern": "src/sdk/**/*.svelte.ts",
    "engine": "vitest",
    "cwd": "{root}",
    "command": ["{exec}vitest", "run", "--config", "./src/config/vitest.config.ts", "--project", "{name}"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/App.test.ts",
    "engine": "vitest",
    "cwd": "{root}",
    "command": ["{exec}vitest", "run", "--config", "./src/config/vitest.config.ts", "--project", "{name}"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/routes/*.test.ts",
    "engine": "vitest",
    "cwd": "{root}",
    "command": ["{exec}vitest", "run", "--config", "./src/config/vitest.config.ts", "--project", "{name}"]
  }
]
'''

[doc('Run dynamic test matrix across SDK and Apps (pass -v for logs, -p for parallel)')]
[group('test')]
[positional-arguments]
test *flags:
    ^{{ CLI }} matrix --title "TEST" --rules '{{ replace(TEST_RULES, '"{exec}', EXEC_JSON) }}' {{ flags }}

[doc('Test coverage via Vitest')]
[group('test')]
[positional-arguments]
coverage *flags:
    ^{{ EXEC }}vitest run --coverage --config ./src/config/vitest.config.ts {{ flags }}
