# check.just — fix · writes & type/quality gates

[doc('Format workspace (oxfmt --write)')]
[group('check')]
fmt:
    ^{{ EXEC }}oxfmt -c src/config/oxfmtrc.json --write .

[doc('Check workspace formatting without modifying files (oxfmt --check)')]
[group('check')]
fmt-check:
    ^{{ EXEC }}oxfmt -c src/config/oxfmtrc.json --check .

[doc('Lint workspace (oxlint)')]
[group('check')]
lint:
    ^{{ EXEC }}oxlint -c src/config/oxlintrc.json .

[doc('Audit all code namespaces (fallow)')]
[group('check')]
audit:
    cd src; ^{{ EXEC }}fallow -c config/fallowrc.json

[doc('Check code health')]
[group('check')]
health:
    cd src; ^{{ EXEC }}fallow health --score -c config/fallowrc.json

# ── Dynamic Matrix Quality Gates ────────────────────────────────────────

# tsrs checks everything, also for svelte-check-native, which adds Svelte's own warnings. The tsconfigs'
# content mappers let tsrs read .svelte and .vue files; they are programs, hence --runExternalCode.
# The Vue mapper looks for a "typescript" package, so apps/vue/package.json gives it tsrs under that name.
TYPES_RULES := '''
[
  {
    "packages": "src/sdk/*",
    "pattern": "src/sdk/*/src/**/*.svelte*",
    "engine": "svelte-check-native",
    "cwd": "{root}",
    "env": { "SVN_ENGINE": "tsrs" },
    "command": ["{exec}svelte-check-native", "--workspace", "{package}", "--tsconfig", "../tsconfig.json", "--config", "vite.config.ts", "--fail-on-warnings"]
  },
  {
    "packages": "src/sdk/*",
    "pattern": "src/sdk/**/src/mod.ts",
    "engine": "tsrs",
    "cwd": "{root}",
    "command": ["{exec}tsrs", "-p", "src/sdk/tsconfig.json", "--noEmit", "--runExternalCode"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/routes",
    "engine": "svelte-check-native",
    "cwd": "{root}",
    "env": { "SVN_ENGINE": "tsrs" },
    "command": ["{exec}svelte-check-native", "--workspace", "{package}", "--tsconfig", "tsconfig.json", "--config", "vite.config.mts", "--fail-on-warnings"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/App.vue",
    "engine": "tsrs",
    "cwd": "{root}",
    "command": ["{exec}tsrs", "-p", "{package}/tsconfig.json", "--noEmit", "--runExternalCode"]
  },
  {
    "packages": "src/apps/*",
    "pattern": "src/apps/**/src/App.tsx",
    "engine": "tsrs",
    "cwd": "{root}",
    "command": ["{exec}tsrs", "-p", "{package}/tsconfig.json", "--noEmit", "--runExternalCode"]
  }
]
'''

[doc('Type-check workspace across SDKs and Apps using declarative rules')]
[group('check')]
[positional-arguments]
types *flags: _sync-kit
    ^{{ CLI }} matrix --title "TYPES" --rules '{{ replace(TYPES_RULES, '"{exec}', EXEC_JSON) }}' {{ flags }}

[doc('Run all check quality gates (changes no source file)')]
[group('check')]
[positional-arguments]
check *args: i18n fmt-check lint (types args) audit
