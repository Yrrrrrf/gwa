import vue from "@vitejs/plugin-vue";
import { arkano } from "arkano/vite";
import { defineGWA } from "../../config/app.config.ts";
import app from "./deno.json" with { type: "json" };

export default defineGWA({
	app,
	plugins: [vue(), arkano({ target: "vue" })],
});
