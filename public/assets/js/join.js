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

    const heading = document.getElementById('join-title');
    const intro = document.getElementById('join-intro');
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
      const isPending = user.providerStatus === 'pending';
      heading.textContent = isPending
        ? 'Your business application is under review.'
        : 'Your business is approved on MtaaLink.';
      intro.textContent = isPending
        ? 'Your application is already linked to this account. You can keep using MtaaLink as a customer while the administrator reviews your business.'
        : 'Your business application has been approved. Open your account to access provider features and continue using customer features with the same login.';
      showAccountMessage(
        isPending
          ? 'No second account is needed. You can check your application status from your MtaaLink account.'
          : 'Your provider access is ready. Your account also remains available for finding and requesting local services.',
        true
      );
      form.hidden = true;
      return;
    }

    heading.textContent = 'Add your business to your MtaaLink account.';
    intro.textContent = 'You are already signed in. Complete your business details below and we will link the application to this account. You do not need another login or password.';

    form.hidden = false;
    button.disabled = false;

    showAccountMessage(
      `Signed in as ${user.email}. Your business application will be linked to this account; no second account or password is needed.`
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
