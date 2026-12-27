// Backend blueprint §9.1. Inputs come from the current database transaction,
// never from a cookie, request payload, or cached client permissions.
const roles = ["owner", "admin", "manager", "rep", "read_only"] as const;
export type Role = (typeof roles)[number];
export type Principal = {
	tenantId: string;
	tenantStatus: string;
	membershipId: string;
	membershipStatus: string;
	role: Role;
	teamIds: readonly string[];
};
const entities = ["account", "contact", "deal", "activity", "task"] as const;
type Entity = (typeof entities)[number];
type RecordAction = "read" | "edit" | "delete" | "reassign" | "export";
type Scope = "all" | "team" | "own" | "none";
const recordMatrix = {
	read: ["all", "all", "team", "own", "team"],
	edit: ["all", "all", "team", "own", "none"],
	delete: ["all", "all", "team", "own", "none"],
	reassign: ["all", "all", "team", "none", "none"],
	export: ["all", "all", "team", "none", "none"],
} as const satisfies Record<RecordAction, readonly Scope[]>;

const owners = ["owner"];
const admins = [...owners, "admin"];
const managers = [...admins, "manager"];
const tenantMatrix = {
	create: [...managers, "rep"],
	import: managers,
	pipelines: admins,
	tags: managers,
	leadForms: admins,
	teams: admins,
	members: admins,
	settings: admins,
	audit: admins,
	billing: owners,
	transfer: owners,
	cancel: owners,
};
type TenantAction = keyof typeof tenantMatrix;
function active(p: Principal | null, tenantId: string): p is Principal {
	return (
		!!p &&
		!!tenantId &&
		p.tenantId === tenantId &&
		!!p.membershipId &&
		p.tenantStatus === "active" &&
		p.membershipStatus === "active" &&
		roles.includes(p.role)
	);
}

type MemberChange = { current: Role | "invite"; next: Role | "remove" };
export function allowsTenant(
	p: Principal | null,
	tenantId: string,
	action: TenantAction,
	options: { passwordRechecked?: boolean; member?: MemberChange } = {},
) {
	if (
		!active(p, tenantId) ||
		!Object.hasOwn(tenantMatrix, action) ||
		!tenantMatrix[action].includes(p.role)
	)
		return false;
	if (action === "transfer") return options.passwordRechecked === true;
	if (action === "members") {
		const change = options.member;
		if (!change || change.next === "owner" || change.current === "owner")
			return false;
		if (change.current === "invite" && change.next === "remove") return false;
		return (
			(change.current === "invite" || roles.includes(change.current)) &&
			(change.next === "remove" || roles.includes(change.next))
		);
	}
	return true;
}

export type Visibility =
	| { scope: "none" }
	| { scope: "all"; tenantId: string }
	| { scope: "own"; tenantId: string; membershipId: string }
	| { scope: "team"; tenantId: string; teamIds: readonly string[] };

export function visibility(
	p: Principal | null,
	tenantId: string,
	action: RecordAction,
	entity: Entity,
	passwordRechecked = false,
): Visibility {
	const deny = { scope: "none" } as const;
	if (
		!active(p, tenantId) ||
		!Object.hasOwn(recordMatrix, action) ||
		!entities.includes(entity)
	)
		return deny;
	if (action === "export" && passwordRechecked !== true) return deny;
	if (
		action === "delete" &&
		p.role === "rep" &&
		entity !== "task" &&
		entity !== "activity"
	)
		return deny;
	const scope = recordMatrix[action][roles.indexOf(p.role)];
	switch (scope) {
		case "all":
			return { scope, tenantId };
		case "own":
			return { scope, tenantId, membershipId: p.membershipId };
		case "team":
			return p.teamIds.length
				? { scope, tenantId, teamIds: [...p.teamIds] }
				: deny;
		default:
			return deny;
	}
}

export function matchesRecord(
	filter: Visibility,
	record: {
		tenantId: string;
		ownerId: string;
		ownerTeamIds: readonly string[];
	},
) {
	if (filter.scope === "none" || filter.tenantId !== record.tenantId)
		return false;
	switch (filter.scope) {
		case "all":
			return true;
		case "own":
			return record.ownerId === filter.membershipId;
		case "team":
			return record.ownerTeamIds.some(
				(id) => !!id && filter.teamIds.includes(id),
			);
		default:
			return false;
	}
}
export { changeUsage } from "./usage.ts";
