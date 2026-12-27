import { createRoot } from "react-dom/client";
import { AppProviders } from "./app/providers/AppProviders.tsx";
import "./styles/base.css";

const root = document.getElementById("root");
if (root) createRoot(root).render(<AppProviders />);
