import vue from "@vitejs/plugin-vue";
import { arkano } from "arkano/vite";
import type { PluginOption } from "vite-plus";
import { defineGWA } from "../../config/app.config.ts";
import app from "./deno.json" with { type: "json" };

export default defineGWA({
	app,
	// The casts keep vue-tsc from crashing while it compares the plugins' types.
	plugins: [vue() as PluginOption, arkano({ target: "vue" }) as PluginOption],
});
