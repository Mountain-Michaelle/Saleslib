import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import tailwind from "@tailwindcss/vite";
import { defineConfig } from "vite";
export default defineConfig({
	plugins: [
		tailwind(),
		{
			name: "saleslib-brotli",
			apply: "build",
			writeBundle(options, bundle) {
				if (!options.dir) throw Error("Missing asset output directory");
				for (const file of Object.keys(bundle)) {
					if (!/\.(js|css)$/.test(file)) continue;
					const path = join(options.dir, file);
					writeFileSync(`${path}.br`, brotliCompressSync(readFileSync(path)));
				}
			},
		},
	],
	build: { manifest: true },
	server: { proxy: { "/api": "http://127.0.0.1:3000" } },
});
