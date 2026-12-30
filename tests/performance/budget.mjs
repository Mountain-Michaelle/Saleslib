import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const root = "apps/web/dist/";
const manifest = JSON.parse(readFileSync(`${root}.vite/manifest.json`, "utf8"));
const size = (file) => gzipSync(readFileSync(root + file)).length;
// Count both entry routes and all imports, once per file.
const files = new Set();
function visit(key) {
	const chunk = manifest[key];
	if (files.has(chunk.file)) return;
	files.add(chunk.file);
	for (const css of chunk.css ?? []) files.add(css);
	for (const dependency of chunk.imports ?? []) visit(dependency);
}
for (const screen of ["SignIn", "Workspace"]) {
	files.clear();
	visit("index.html");
	if (screen === "SignIn") visit("src/app/layouts/SignIn.tsx");
	else {
		visit("src/app/layouts/Report.tsx");
		visit("src/app/layouts/Workspace.tsx");
	}
	for (const [suffix, limit] of [
		[".js", 150000],
		[".css", 30000],
	]) {
		const total = [...files]
			.filter((name) => name.endsWith(suffix))
			.reduce((sum, file) => sum + size(file), 0);
		console.log(screen, suffix, total, "bytes gzipped");
		assert.ok(total > 0 && total <= limit);
	}
}
for (const chunk of Object.values(manifest))
	if (chunk.isDynamicEntry) assert.ok(size(chunk.file) <= 60000);
