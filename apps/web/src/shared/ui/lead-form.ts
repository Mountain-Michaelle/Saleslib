import { leadScript } from "../api-client/lead-embed.ts";
export function embed(row: { consent_text: string; public_key: string }) {
	const consent = row.consent_text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
	return `<form>
  <label>Name <input name="first_name" maxlength="100" autocomplete="given-name"></label>
  <label>Email <input type="email" name="email" required autocomplete="email"></label>
  <label hidden>Website <input name="website" tabindex="-1" autocomplete="off"></label>
  <label><input type="checkbox" name="consent" required> ${consent}</label>
  <button>Submit</button><p role="status"></p>
</form>
${leadScript(row.public_key)}`;
}
