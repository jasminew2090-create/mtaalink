'use strict';

(() => {
  const page = document.body.dataset.authPage;
  const message = document.getElementById('auth-message');
  const accountError = document.getElementById('account-error');

  async function request(path, options = {}) {
    const response = await fetch(`/api/auth${path}`, {
      credentials: 'same-origin',
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });

    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }

    if (!response.ok) {
      throw new Error(data.error || 'Something went wrong. Please try again.');
    }
    return data;
  }

  function showMessage(target, text, isError = false) {
    if (!target) return;
    target.textContent = text;
    target.classList.toggle('is-error', isError);
    target.classList.toggle('is-success', !isError);
  }

  function wireLogin() {
    const form = document.getElementById('login-form');
    const button = document.getElementById('login-submit');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      showMessage(message, 'Signing you in…');
      button.disabled = true;
      const values = new FormData(form);
      try {
        await request('/login', {
          method: 'POST',
          body: JSON.stringify({
            email: values.get('email'),
            password: values.get('password')
          })
        });
        window.location.replace('/account');
      } catch (error) {
        showMessage(message, error.message, true);
      } finally {
        button.disabled = false;
      }
    });
  }

  function wireRegistration() {
    const form = document.getElementById('register-form');
    const button = document.getElementById('register-submit');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const values = new FormData(form);
      const password = values.get('password');
      if (password !== values.get('confirmPassword')) {
        showMessage(message, 'Your passwords do not match.', true);
        return;
      }
      showMessage(message, 'Creating your account…');
      button.disabled = true;
      try {
        await request('/register', {
          method: 'POST',
          body: JSON.stringify({
            displayName: values.get('displayName'),
            email: values.get('email'),
            password
          })
        });
        window.location.replace('/account');
      } catch (error) {
        showMessage(message, error.message, true);
      } finally {
        button.disabled = false;
      }
    });
  }

  async function loadAccount() {
    try {
      const data = await request('/me');
      const user = data.user;
      document.getElementById('account-title').textContent = `Welcome, ${user.displayName}`;
      document.getElementById('account-email').textContent = user.email;
      const isCustomer = user.accountType === 'customer';
      const status = user.providerStatus || null;
      const hasProviderApplication = Boolean(status);

      document.getElementById('account-type').textContent = isCustomer
        ? (status === 'approved' ? 'Customer and approved provider'
          : status ? 'Customer · provider applicant' : 'Customer')
        : 'Business provider';

      if (hasProviderApplication || !isCustomer) {
        document.getElementById('provider-status-row').hidden = false;
        document.getElementById('provider-status').textContent =
          (status || 'No application').replaceAll('_', ' ');

        document.getElementById('account-message').textContent = ({
          pending: 'Your business application is awaiting administrator review. You can continue using your customer account while we review it.',
          approved: 'Your business application is approved. You can now use provider features and continue using customer features. Business verification is a separate review process.',
          rejected: 'Your business application was not approved. You may submit a new application after addressing the review feedback.'
        }[status] || 'Your provider account is ready.');

        if (user.providerVerificationStatus) {
          document.getElementById('verification-status-row').hidden = false;
          document.getElementById('verification-status').textContent =
            user.providerVerificationStatus.replaceAll('_', ' ');
        }
      } else {
        document.getElementById('account-message').textContent =
          'Your MtaaLink account is ready. Find local services, or add your business using this same account.';
      }

      if (status === 'approved') {
        document.getElementById('provider-leads-link').hidden = false;
      }

      if (status === 'rejected' || (isCustomer && !status)) {
        const providerApplyLink = document.getElementById('provider-apply-link');
        providerApplyLink.hidden = false;
        providerApplyLink.textContent = status === 'rejected'
          ? 'Review and resubmit application'
          : 'Add your business';
      }
    } catch (error) {
      if (error.message === 'Authentication required.') {
        window.location.replace('/login');
        return;
      }
      showMessage(accountError, error.message, true);
    }
  }

  function wireLogout() {
    document.getElementById('logout-button').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await request('/logout', { method: 'POST', body: '{}' });
        window.location.replace('/');
      } catch (error) {
        showMessage(accountError, error.message, true);
        button.disabled = false;
      }
    });
  }

  if (page === 'login') wireLogin();
  if (page === 'register') wireRegistration();
  if (page === 'account') {
    wireLogout();
    loadAccount();
  }
})();
