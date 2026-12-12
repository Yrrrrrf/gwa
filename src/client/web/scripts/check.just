# check.just — fix · writes & type/quality gates

[doc('Format workspace (oxfmt)')]
[group('check')]
fmt:
    ^{{ EXEC }}oxfmt -c src/config/oxfmtrc.json --write .

[doc('Lint workspace (oxlint)')]
[group('check')]
lint:
    -^{{ EXEC }}oxlint -c src/config/oxlintrc.json .

[doc('Audit all code namespaces')]
[group('check')]
audit:
    cd src; ^{{ EXEC }}fallow -c config/fallowrc.json

[doc('Check code health')]
[group('check')]
health:
    cd src; ^{{ EXEC }}fallow health --score -c config/fallowrc.json

# ── Dynamic Matrix Quality Gates ────────────────────────────────────────

TYPES_RULES := '''
[
  {
    "packages": "src/sdk/*",
    "pattern": "src/sdk/**/*.svelte.ts",
    "engine": "svelte-check-native",
    "cwd": "{root}",
    "env": { "SVN_ENGINE": "tsrs" },
    "command": ["{exec}svelte-check-native", "--workspace", "{package}", "--tsconfig", "../tsconfig.json", "--config", "vite.config.ts"]
  },
  {
    "packages": "src/sdk/*",
    "pattern": "src/sdk/**/src/mod.ts",
    "engine": "tsrs",
    "cwd": "{root}",
    "command": ["{exec}tsrs", "-p", "src/sdk/tsconfig.json", "--noEmit"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/routes",
    "engine": "svelte-check-native",
    "cwd": "{root}",
    "env": { "SVN_ENGINE": "tsrs" },
    "command": ["{exec}svelte-check-native", "--workspace", "{package}", "--tsconfig", "tsconfig.json", "--config", "vite.config.mts"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/App.vue",
    "engine": "vue-tsc",
    "cwd": "{root}",
    "command": ["{exec}vue-tsc", "-p", "{package}/tsconfig.json", "--noEmit"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/App.tsx",
    "engine": "tsrs",
    "cwd": "{root}",
    "command": ["{exec}tsrs", "-p", "{package}/tsconfig.json", "--noEmit"]
  }
]
'''

[doc('Type-check workspace across SDKs and Apps using declarative rules')]
[group('check')]
[positional-arguments]
types *flags:
    ^{{ CLI }} matrix --title "TYPES" --rules '{{ replace(TYPES_RULES, '"{exec}', EXEC_JSON) }}' {{ flags }}

[doc('Run all check quality gates (pass -v for detailed logs, -b for timing, -p for parallel)')]
[group('check')]
[positional-arguments]
check *args: fmt lint (types args)
