<script lang="ts">
import { createClient } from "@sdk/api";
import { type AppVersion, appUrl, gwa, otherApps, probeApp } from "@sdk/core";
import type { AppSwitcherProps as Props } from "./props.ts";

// One button per other app (deploy.toml order) and one for the API, each with a live dot.
// An app is live when its version.json answers: in dev on its own port, in production on this origin.
let { every = 5000 }: Props = $props();

type Status = { readonly live: boolean; readonly detail: string };
const info = gwa();
const apps = otherApps(info).map((app) => ({ ...app, url: appUrl(app, info) }));
const api = createClient();
let appStatus = $state<Record<string, Status>>({});
let apiStatus = $state<Status>({ live: false, detail: "…" });

const fromVersion = (found: AppVersion | null): Status =>
	found ? { live: true, detail: `v${found.version}` } : { live: false, detail: "offline" };

// /health answers as soon as the server runs; /ready once the engine has started.
async function checkApi(): Promise<Status> {
	try {
		await api.health();
	} catch {
		return { live: false, detail: "offline" };
	}
	try {
		return (await api.ready()).ready ? { live: true, detail: "ready" } : { live: false, detail: "starting" };
	} catch {
		return { live: false, detail: "starting" };
	}
}

async function check() {
	const found = await Promise.all(apps.map((app) => probeApp(app.url, app.name)));
	appStatus = Object.fromEntries(apps.map((app, i) => [app.name, fromVersion(found[i])]));
	apiStatus = await checkApi();
}

$effect(() => {
	check();
	const timer = setInterval(check, every);
	return () => clearInterval(timer);
});
</script>

<nav class="flex flex-wrap items-center justify-center gap-2" aria-label="GWA apps">
  {#each apps as app (app.name)}
    {@const status = appStatus[app.name]}
    <a href={app.url} class="btn btn-sm btn-outline gap-2" title="{app.name}: {status?.detail ?? 'checking'}">
      {#if status?.live}
        <img src="{app.url}{app.name}.svg" alt="" class="w-5 h-5" />
      {:else}
        <span class="w-5 h-5 grid place-items-center rounded bg-base-300 text-xs uppercase">{app.name[0]}</span>
      {/if}
      <span>{app.name}</span>
      <span class="inline-block w-2 h-2 rounded-full {status?.live ? 'bg-success' : 'bg-error'}"></span>
      <span class="text-xs opacity-60">{status?.detail ?? "…"}</span>
    </a>
  {/each}
  <span class="btn btn-sm btn-ghost gap-2 cursor-default" title="API: {apiStatus.detail}">
    <span class="font-mono text-xs">/api</span>
    <span class="inline-block w-2 h-2 rounded-full {apiStatus.live ? 'bg-success' : apiStatus.detail === 'starting' ? 'bg-warning' : 'bg-error'}"></span>
    <span class="text-xs opacity-60">{apiStatus.detail}</span>
  </span>
</nav>
