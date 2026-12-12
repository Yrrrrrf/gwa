import vue from "@vitejs/plugin-vue";
import { arkano } from "arkano/vite";
import { defineGWA, type PluginOption } from "../../config/app.config.ts";
import app from "./deno.json" with { type: "json" };

export default defineGWA({
	app,
	plugins: [
		vue() as PluginOption,
		...(arkano({ target: "vue" }) as PluginOption[]),
	],
});
