import tailwind from "@tailwindcss/vite";
import { defineConfig } from "vite";
export default defineConfig({
	plugins: [tailwind()],
	build: { manifest: true },
	server: { proxy: { "/api": "http://127.0.0.1:3000" } },
});
