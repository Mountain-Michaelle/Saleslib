import assert from "node:assert/strict";
import { test } from "node:test";
import {
	allowsTask,
	allowsTenant,
	matchesRecord,
	type Principal,
	type Role,
	visibility,
} from "@saleslib/core/authz";

const actor: Principal = {
	tenantId: "a",
	membershipId: "user",
	role: "owner",
	membershipStatus: "active",
	tenantStatus: "active",
	teamIds: ["red"],
};
const expected: Record<Role, [string, string]> = {
	owner: ["111111111111", "AAAAA"],
	admin: ["111111111000", "AAAAA"],
	manager: ["110100000000", "TTTTT"],
	rep: ["100000000000", "OOO--"],
	read_only: ["000000000000", "T----"],
};
for (const role of Object.keys(expected) as Role[]) {
	test(`§9.1 permissions for ${role}`, () => {
		const p = { ...actor, role };
		const actions = [
			"create",
			"import",
			"pipelines",
			"tags",
			"leadForms",
			"teams",
			"members",
			"settings",
			"audit",
			"billing",
			"transfer",
			"cancel",
		] as const;
		assert.equal(
			actions
				.map((a) =>
					Number(
						allowsTenant(p, "a", a, {
							passwordRechecked: true,
							member: { current: "rep", next: "manager" },
						}),
					),
				)
				.join(""),
			expected[role][0],
		);
		for (const entity of [
			"account",
			"contact",
			"deal",
			"activity",
			"task",
		] as const) {
			const scopes = (
				["read", "edit", "delete", "reassign", "export"] as const
			).map((action) => {
				const { scope } = visibility(p, "a", action, entity, true);
				return { none: "-", team: "T", all: "A", own: "O" }[scope];
			});
			assert.equal(
				scopes.join(""),
				role === "rep" && !["task", "activity"].includes(entity)
					? "OO---"
					: expected[role][1],
			);
		}
	});
}
test("deny missing, revoked, suspended, cross-tenant and unknown permissions", () => {
	for (const p of [
		null,
		{ ...actor, membershipStatus: "revoked" },
		{ ...actor, tenantStatus: "suspended" },
		{ ...actor, tenantId: "b" },
	]) {
		assert.equal(allowsTenant(p, "a", "create"), false);
		assert.equal(visibility(p, "a", "read", "account").scope, "none");
	}
	assert.equal(allowsTenant(actor, "a", "constructor" as never), false);
	assert.equal(
		visibility(actor, "a", "unexpected" as never, "account").scope,
		"none",
	);
});
test("team changes and downgrades immediately narrow visibility", () => {
	const record = { tenantId: "a", ownerId: "other", ownerTeamIds: ["red"] };
	const canRead = (p: Principal) =>
		matchesRecord(visibility(p, "a", "read", "deal"), record);
	const manager = { ...actor, role: "manager" } as const;
	assert.ok(canRead(manager));
	assert.ok(!canRead({ ...manager, teamIds: ["blue"] }));
	assert.ok(!canRead({ ...manager, teamIds: [] }));
	assert.ok(!canRead({ ...manager, role: "rep" }));
	assert.ok(
		!matchesRecord(visibility(actor, "a", "read", "deal"), {
			...record,
			tenantId: "b",
		}),
	);
});
test("owner changes require a dedicated flow and sensitive actions require reauthentication", () => {
	for (const role of ["admin", "owner"] as const) {
		assert.ok(
			!allowsTenant({ ...actor, role }, "a", "members", {
				member: { current: "owner", next: "remove" },
			}),
		);
		assert.ok(
			!allowsTenant({ ...actor, role }, "a", "members", {
				member: { current: "invite", next: "owner" },
			}),
		);
	}
	assert.ok(!allowsTenant(actor, "a", "transfer"));
	assert.equal(visibility(actor, "a", "export", "contact").scope, "none");
});
test("task creators keep read, cancel and reassignment within the active tenant", () => {
	const task = {
		tenantId: "a",
		createdBy: actor.membershipId,
		assigneeId: "other",
		assigneeTeams: ["blue"],
	};
	for (const role of ["manager", "rep", "read_only"] as const) {
		const principal = { ...actor, role };
		for (const action of ["read", "cancel", "reassign"] as const) {
			assert.ok(allowsTask(principal, task, action));
			assert.ok(
				!allowsTask(
					{ ...principal, membershipStatus: "removed" },
					task,
					action,
				),
			);
			assert.ok(!allowsTask(principal, { ...task, tenantId: "b" }, action));
			assert.ok(!allowsTask(principal, { ...task, createdBy: null }, action));
		}
	}
});
