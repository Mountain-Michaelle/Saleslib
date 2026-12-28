export function leadScript(publicKey: string) {
	return `<script>
(() => {
  const form = document.currentScript.previousElementSibling;
  let key = crypto.randomUUID();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    const status = form.querySelector('p');
    const data = Object.fromEntries(new FormData(form));
    if (!data.first_name) delete data.first_name;
    data.consent = data.consent === 'on';
    button.disabled = true;
    try {
      const response = await fetch('${location.origin}/public/v1/leads?key=${publicKey}', {
        method: 'POST', credentials: 'omit',
        headers: {'Content-Type': 'application/json', 'Idempotency-Key': key},
        body: JSON.stringify(data)
      });
      if (!response.ok) {
        if (response.status === 400) key = crypto.randomUUID();
        throw Error();
      }
      status.textContent = 'Thank you. Your details were received.';
      form.reset();
      key = crypto.randomUUID();
    } catch {
      status.textContent = 'Unable to submit. Check your details and retry.';
    } finally { button.disabled = false; }
  });
})();
</script>`;
}
