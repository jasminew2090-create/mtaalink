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
      document.getElementById('account-type').textContent =
        user.accountType === 'provider' ? 'Business provider' : 'Customer';

      if (user.accountType === 'provider') {
        document.getElementById('provider-status-row').hidden = false;
        const status = user.providerStatus || 'No application';
        document.getElementById('provider-status').textContent =
          status.replaceAll('_', ' ');
        document.getElementById('account-message').textContent = ({
          pending: 'Your business application is awaiting administrator review. You can sign in here to check its status.',
          approved: 'Your business application is approved. Business verification is a separate review process.',
          rejected: 'Your business application was not approved. Please contact MtaaLink support for next steps.'
        }[status] || 'Your provider account is ready.');

        if (user.providerVerificationStatus) {
          document.getElementById('verification-status-row').hidden = false;
          document.getElementById('verification-status').textContent =
            user.providerVerificationStatus.replaceAll('_', ' ');
        }
        if (status === 'approved') {
          const leadsLink = document.getElementById('provider-leads-link');
          if (leadsLink) leadsLink.hidden = false;
        }
      } else {
        document.getElementById('account-message').textContent =
          'Your customer account is ready. Explore local services and businesses on MtaaLink.';
        document.getElementById('provider-apply-link').hidden = false;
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
