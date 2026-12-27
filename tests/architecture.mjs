import assert from "node:assert/strict";
import { globSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { test } from "node:test";

test("blueprint workspaces and infrastructure exist", () => {
	for (const name of [
		"apps/api",
		"apps/web",
		"apps/worker",
		"packages/core",
		"packages/db",
		"packages/contracts",
		"packages/config",
		"packages/observability",
	]) {
		const manifest = JSON.parse(readFileSync(`${name}/package.json`, "utf8"));
		assert.equal(manifest.name, `@saleslib/${name.split("/")[1]}`);
	}
	for (const path of [
		"apps/api/src/routes/v1",
		"apps/api/src/routes/public/v1",
		"apps/worker/src/handlers",
		"apps/worker/src/scheduler",
		"apps/web/src/shared/api-client",
		"apps/web/src/features",
		"packages/contracts/v1",
		"packages/db/migrations",
		"tests/isolation",
		"docs/adr",
		"infra",
	]) {
		assert.ok(statSync(path).isDirectory(), path);
	}
});
test("workspace imports use package exports and declared dependencies", () => {
	for (const file of globSync("{apps,packages}/*/**/*.{ts,tsx,mjs}")) {
		const root = file.split("/").slice(0, 2).join("/");
		const manifest = JSON.parse(readFileSync(`${root}/package.json`, "utf8"));
		const source = readFileSync(file, "utf8");
		for (const [, spec] of source.matchAll(
			/\b(?:from\s+|import\s*\(?\s*)["']([^"']+)["']/g,
		)) {
			if (spec === "pg" || spec.startsWith("pg/"))
				assert.ok(file.startsWith("packages/db/gateway/"), file);
			if (spec.startsWith("@saleslib/db"))
				assert.ok(
					file === "apps/api/src/server.ts" ||
						file === "apps/worker/src/server.ts" ||
						file.startsWith("packages/core/"),
					file,
				);
			if (file.startsWith("apps/api/src/routes/"))
				assert.doesNotMatch(source, /\.query\s*\(/);
			if (spec.startsWith(".")) {
				const path = relative(root, resolve(dirname(file), spec));
				assert.ok(!path.startsWith("../"), `${file} reaches outside ${root}`);
			}
			if (spec.startsWith("@saleslib/")) {
				const name = spec.split("/").slice(0, 2).join("/");
				assert.ok(
					manifest.dependencies?.[name],
					`${file} undeclared dependency ${name}`,
				);
				if (root === "apps/web") assert.equal(name, "@saleslib/contracts");
			}
		}
	}
});
test("web requests and form controls use shared boundaries", () => {
	for (const file of globSync("apps/web/src/**/*.{ts,tsx}")) {
		const source = readFileSync(file, "utf8");
		if (!file.includes("/shared/api-client/"))
			assert.doesNotMatch(source, /\b(?:fetch\s*\(|XMLHttpRequest\b)/, file);
		if (!file.includes("/shared/ui/"))
			assert.doesNotMatch(source, /<(?:input|select|textarea|button)\b/, file);
	}
});
