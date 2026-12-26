import react from "@vitejs/plugin-react";
import { arkano } from "arkano/vite";
import { defineGWA } from "../../config/app.config.ts";
import app from "./deno.json" with { type: "json" };

export default defineGWA({
	app,
	plugins: [react(), arkano({ target: "react" })],
});
