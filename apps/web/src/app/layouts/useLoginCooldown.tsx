import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../../shared/api-client/index.ts";

// Persist only a deadline, never an account identifier or an authenticator value.
const key = "saleslib.login.retryAt";
function read() {
	try {
		return Number(sessionStorage.getItem(key)) || 0;
	} catch {
		return 0;
	}
}
export function useLoginCooldown() {
	const [deadline, setDeadline] = useState(read);
	const [now, setNow] = useState(Date.now);
	const change = useCallback((value: number) => {
		setNow(Date.now());
		setDeadline(value);
		try {
			if (value) sessionStorage.setItem(key, String(value));
			else sessionStorage.removeItem(key);
		} catch {
			/* Private browsing may disable storage. */
		}
	}, []);
	useEffect(() => {
		if (!deadline) return;
		const tick = () => {
			const time = Date.now();
			setNow(time);
			if (time >= deadline) change(0);
		};
		tick();
		const timer = setInterval(tick, 1000);
		document.addEventListener("visibilitychange", tick);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", tick);
		};
	}, [deadline, change]);
	const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
	return {
		handle(error: unknown) {
			if (
				!(
					error instanceof ApiError &&
					error.status === 429 &&
					error.retryAfter &&
					error.retryAfter > 0 &&
					Number.isFinite(error.retryAfter)
				)
			)
				return false;
			change(Date.now() + error.retryAfter * 1000);
			return true;
		},
		clear: () => change(0),
		notice: seconds > 0 && (
			<p>
				Too many attempts. Try again in{" "}
				<span role="timer" className="font-mono tabular-nums">
					{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
				</span>
				.
			</p>
		),
	};
}
