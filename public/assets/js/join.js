'use strict';

(() => {
  const form = document.getElementById('join-form');
  const message = document.getElementById('join-message');
  const button = document.getElementById('join-submit');
  const accountMessage = document.getElementById('join-account-message');
  const accountLink = document.getElementById('join-account-link');
  let signedInUser = null;

  // Wait for session detection before allowing form submission.
  form.hidden = true;
  button.disabled = true;

  function showAccountMessage(text, showLink = false) {
    accountMessage.textContent = text;
    accountMessage.hidden = false;
    accountLink.hidden = !showLink;
  }

  function prepareForExistingAccount(user) {
    signedInUser = user;

    const nameField = document.getElementById('contactName');
    const emailField = document.getElementById('email');

    nameField.value = user.displayName;
    emailField.value = user.email;
    nameField.readOnly = true;
    emailField.readOnly = true;

    form.querySelector('label[for="contactName"]').textContent =
      'MtaaLink account name';
    form.querySelector('label[for="email"]').textContent =
      'MtaaLink account email';

    for (const id of ['password', 'confirmPassword']) {
      const field = document.getElementById(id);
      field.required = false;
      field.hidden = true;
      form.querySelector(`label[for="${id}"]`).hidden = true;
    }

    if (user.providerStatus === 'pending' || user.providerStatus === 'approved') {
      showAccountMessage(
        user.providerStatus === 'pending'
          ? 'Your account already has a provider application awaiting administrator review. You can continue using MtaaLink as a customer.'
          : 'Your business application is already approved. Open your account to access your provider features.',
        true
      );
      form.hidden = true;
      return;
    }

    form.hidden = false;
    button.disabled = false;

    showAccountMessage(
      `You are signed in as ${user.email}. This application will be linked to your existing MtaaLink account; no new password or account is needed.`
    );
    button.textContent = 'Submit provider application';
  }

  async function detectExistingAccount() {
    try {
      const response = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
      });

      if (response.status === 401) {
        form.hidden = false;
        button.disabled = false;
        return;
      }

      const result = await response.json().catch(() => ({}));

      if (!response.ok || !result.user) {
        throw new Error(
          result.error || 'We could not check your MtaaLink session. Please reload the page.'
        );
      }

      prepareForExistingAccount(result.user);
    } catch (error) {
      showAccountMessage(
        error.message || 'We could not check your MtaaLink session. Please reload the page.'
      );
      form.hidden = true;
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();

    const values = Object.fromEntries(new FormData(form).entries());

    if (!signedInUser && values.password !== values.confirmPassword) {
      message.textContent = 'Your passwords do not match.';
      return;
    }

    if (signedInUser) {
      delete values.password;
      delete values.confirmPassword;
    } else {
      delete values.confirmPassword;
    }

    button.disabled = true;
    message.textContent = signedInUser
      ? 'Submitting your provider application…'
      : 'Creating your provider account and submitting your application…';

    try {
      const response = await fetch(
        signedInUser
          ? '/api/provider-applications'
          : '/api/auth/register-provider',
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify(values)
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || 'Your application could not be submitted.');
      }

      message.textContent = result.message ||
        'Your application has been received and is awaiting review.';

      window.location.replace('/account');
    } catch (error) {
      message.textContent = error.message || 'Connection error. Please try again.';
    } finally {
      button.disabled = false;
    }
  });

  detectExistingAccount();
})();
