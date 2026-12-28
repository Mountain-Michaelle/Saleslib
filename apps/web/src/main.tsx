import { createRoot } from "react-dom/client";
import { AppProviders } from "./app/providers/AppProviders.tsx";
import "./styles/base.css";

window.addEventListener(
	"saleslib:update",
	() => {
		const notice = document.createElement("aside");
		notice.className = "update-notice";
		notice.setAttribute("role", "alert");
		notice.textContent =
			"A new version is required. Copy any unsaved changes before reloading. ";
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = "Reload to update";
		button.onclick = () => window.location.reload();
		notice.append(button);
		document.body.prepend(notice);
	},
	{ once: true },
);
const root = document.getElementById("root");
if (root) createRoot(root).render(<AppProviders />);
