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

  async function loadUserNotifications() {
    try {
      const response = await fetch('/api/auth/notifications', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Notifications could not be loaded.');
      for (const [scope, id] of [['customer', 'customer-notification-list'], ['provider', 'provider-notification-list']]) {
        const container = document.getElementById(id); if (!container) continue;
        container.replaceChildren();
        const items = (data.notifications || []).filter(item => item.scope === scope);
        if (!items.length) { const empty = document.createElement('p'); empty.className = 'notification-empty'; empty.textContent = scope === 'customer' ? 'No customer updates yet.' : 'No provider updates yet.'; container.append(empty); continue; }
        items.forEach(item => {
          const link = document.createElement('a'); link.className = 'notification-item'; link.href = item.href; if (!item.read_at) link.classList.add('is-unread');
          const title = document.createElement('strong'); title.className = 'notification-title'; title.textContent = item.title;
          const body = document.createElement('span'); body.className = 'notification-message'; body.textContent = item.message;
          const date = document.createElement('time'); date.className = 'notification-time'; date.textContent = new Date(item.created_at).toLocaleString();
          link.append(title, body, date);
          link.addEventListener('click', async event => { event.preventDefault(); try { await fetch('/api/auth/notifications/' + encodeURIComponent(item.id) + '/read', { method: 'PATCH', credentials: 'same-origin', headers: { Accept: 'application/json' } }); } finally { window.location.href = link.href; } });
          container.append(link);
        });
      }
    } catch (error) { showMessage(accountError, error.message, true); }
  }

  async function loadAccount() {
    try {
      const data = await request('/me');
      const user = data.user;
      loadUserNotifications();
      document.getElementById('account-title').textContent = `Welcome, ${user.displayName}`;
      document.getElementById('account-email').textContent = user.email;
      const isCustomer = user.accountType === 'customer';
      const status = user.providerStatus || null;
      const hasProviderApplication = Boolean(status);

      const providerWorkspaceStatus = document.getElementById('provider-workspace-status');
      if (providerWorkspaceStatus) {
        const providerWorkspaceMessages = {
          pending: 'Your business application is awaiting administrator review.',
          approved: 'Your provider application is approved. You can now browse matching leads. Business verification is a separate review process.',
          rejected: 'Your business application was not approved. Review the feedback and resubmit your application after addressing it.'
        };
        providerWorkspaceStatus.textContent = status
          ? (providerWorkspaceMessages[status] || ('Your provider application status is ' + status.replaceAll('_', ' ') + '. Contact MtaaLink support if you need help.'))
          : 'You have not submitted a provider application. Apply using this same account. Administrator approval is required before you can access matching leads.';
      }

      document.getElementById('account-type').textContent = isCustomer
        ? (status === 'approved' ? 'Customer and approved provider'
          : status ? 'Customer · provider applicant' : 'Customer')
        : 'Customer and business provider';

      if (hasProviderApplication || !isCustomer) {
        document.getElementById('provider-status-row').hidden = false;
        document.getElementById('provider-status').textContent =
          (status || 'No application').replaceAll('_', ' ');

        document.getElementById('account-message').textContent = ({
          pending: 'You can continue using customer features while we review your application.',
          approved: 'You can continue using customer features from the workspace above.',
          rejected: 'You can continue using customer features while you address the review feedback.'
        }[status] || (status ? 'You can continue using customer features from the workspace above.' : 'You can use customer features without applying as a provider.'));

        if (user.providerVerificationStatus) {
          document.getElementById('verification-status-row').hidden = false;
          document.getElementById('verification-status').textContent =
            user.providerVerificationStatus.replaceAll('_', ' ');
        }
      } else {
        document.getElementById('account-message').textContent =
          'You can use customer features without applying as a provider.';
      }

      if (status === 'approved') {
        document.getElementById('provider-leads-link').hidden = false;
        const verificationLink = document.getElementById('provider-verification-link');
        if (verificationLink) {
          verificationLink.hidden = false;
        }
      }

      if (status === 'rejected' || !status) {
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
