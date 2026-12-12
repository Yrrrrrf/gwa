<script setup lang="ts">
import { AppSwitcher, Icon, SharedCounter, selfApp, setFavicon } from "#lib";
import pkg from "../deno.json" with { type: "json" };

const logo = selfApp().logo; // src/lib/assets/vue.svg, under this app's path
setFavicon(logo);
</script>

<template>
	<Teleport to="head">
		<title>{{ pkg.name }}</title>
	</Teleport>

	<div
		class="min-h-screen bg-base-100 flex flex-col items-center justify-center p-8 text-center gap-6"
	>
		<AppSwitcher />
		<div class="flex items-center gap-3">
			<img :src="logo" alt="Vue logo" class="w-16 h-16" />
			<h1 class="text-3xl font-bold">{{ pkg.name }}</h1>
		</div>
		<p class="text-sm opacity-70 max-w-md">{{ pkg.description }}</p>
		<div class="flex items-center gap-2">
			<Icon route="/dashboard" :size="24" color="currentColor" />
			<span class="text-sm opacity-60">Universal Svelte Component</span>
		</div>
		<SharedCounter />
	</div>
</template>
