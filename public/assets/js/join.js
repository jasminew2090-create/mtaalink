'use strict';

(() => {
  const form = document.getElementById('join-form');
  const message = document.getElementById('join-message');
  const button = document.getElementById('join-submit');

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());

    if (values.password !== values.confirmPassword) {
      message.textContent = 'Your passwords do not match.';
      return;
    }

    delete values.confirmPassword;
    button.disabled = true;
    message.textContent = 'Creating your provider account and submitting your application…';

    try {
      const response = await fetch('/api/auth/register-provider', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(values)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Your application could not be submitted.');
      message.textContent = result.message;
      window.location.replace('/account');
    } catch (error) {
      message.textContent = error.message || 'Connection error. Please try again.';
    } finally {
      button.disabled = false;
    }
  });
})();
