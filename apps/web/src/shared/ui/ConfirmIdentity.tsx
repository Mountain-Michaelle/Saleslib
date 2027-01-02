import { useAuth } from "../../app/contexts/auth/index.tsx";
import { Field } from "./index.tsx";

// The server chooses the required proof from the account's credential type.
export function ConfirmIdentity({ id, label }: { id: string; label: string }) {
	const { session } = useAuth();
	return session?.googleOnly ? (
		<div>
			<Field
				id={id}
				name="password"
				type="text"
				label="Fresh authenticator code"
				inputMode="numeric"
				autoComplete="one-time-code"
				maxLength={6}
				pattern="[0-9]{6}"
				required
			/>
			<p className="text-sm">
				Use a new six-digit code from your Saleslib authenticator.
			</p>
		</div>
	) : (
		<Field
			id={id}
			label={label}
			name="password"
			type="password"
			autoComplete="current-password"
			required
		/>
	);
}
