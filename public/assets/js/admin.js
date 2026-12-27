'use strict';

(() => {
  const $ = selector => document.querySelector(selector);

  const state = {
    admin: null,
    status: 'pending',
    offset: 0,
    limit: 25,
    total: 0,
    applications: [],
    selected: null,
    requestId: 0,
    searchTimer: null
  };

  const loginView = $('#login-view');
  const dashboardView = $('#dashboard-view');
  const loginForm = $('#login-form');
  const loginMessage = $('#login-message');
  const loginButton = $('#login-button');
  const dashboardMessage = $('#dashboard-message');
  const applicationsList = $('#applications-list');
  const reviewDialog = $('#review-dialog');

  async function api(path, options = {}) {
    const response = await fetch(`/api/admin${path}`, {
      credentials: 'same-origin',
      ...options,
      headers: {
        Accept: 'application/json',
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
      const error = new Error(
        data.error || `Request failed (${response.status}).`
      );
      error.status = response.status;
      throw error;
    }

    return data;
  }

  function showLogin(message = '') {
    state.admin = null;
    loginView.hidden = false;
    dashboardView.hidden = true;
    reviewDialog.hidden = true;
    loginMessage.textContent = message;
    loginButton.disabled = false;
  }

  function showDashboard(admin) {
    state.admin = admin;
    loginView.hidden = true;
    dashboardView.hidden = false;
    $('#sidebar-admin-email').textContent = admin.email;
    $('.user-avatar').textContent = (admin.email[0] || 'A').toUpperCase();
  }

  function handleRequestError(error, destination) {
    if (error.status === 401) {
      showLogin('Your administrator session has expired. Please sign in again.');
      return;
    }

    destination.textContent = error.message || 'Something went wrong. Please try again.';
  }

  function setMessage(message) {
    dashboardMessage.textContent = message;
  }

  async function refreshAll() {
    setMessage('');
    await Promise.all([loadStats(), loadApplications()]);
  }

  async function loadStats() {
    try {
      const data = await api('/stats');
      $('#count-pending').textContent = data.counts.pending;
      $('#count-approved').textContent = data.counts.approved;
      $('#count-rejected').textContent = data.counts.rejected;
      $('#sidebar-pending').textContent = data.counts.pending;
    } catch (error) {
      handleRequestError(error, dashboardMessage);
    }
  }

  async function loadApplications() {
    const requestId = ++state.requestId;

    applicationsList.replaceChildren();
    const loading = document.createElement('div');
    loading.className = 'loading-state';
    loading.textContent = 'Loading applications…';
    applicationsList.append(loading);

    const query = new URLSearchParams({
      status: state.status,
      limit: String(state.limit),
      offset: String(state.offset)
    });

    const search = $('#application-search').value.trim();
    if (search) query.set('search', search);

    try {
      const data = await api(`/applications?${query}`);

      if (requestId !== state.requestId) return;

      state.applications = data.applications;
      state.total = data.pagination.count;

      renderApplications();
    } catch (error) {
      if (requestId !== state.requestId) return;

      applicationsList.replaceChildren();
      handleRequestError(error, dashboardMessage);
    }
  }

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function formatDate(value) {
    if (!value) return 'Not recorded';

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';

    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(date);
  }

  function renderApplications() {
    applicationsList.replaceChildren();

    const filtered = state.applications;
    const total = state.total;

    $('#results-count').textContent =
      `${total} application${total === 1 ? '' : 's'}`;

    const start = total === 0 ? 0 : state.offset + 1;
    const end = Math.min(state.offset + filtered.length, total);

    $('#pagination-info').textContent =
      `Showing ${start}–${end} of ${total}`;

    $('#previous-page').disabled = state.offset === 0;
    $('#next-page').disabled = state.offset + state.limit >= total;

    if (filtered.length === 0) {
      applicationsList.append(
        element('div', 'empty-state', 'No applications found for this view.')
      );
      return;
    }

    filtered.forEach(application => {
      applicationsList.append(createApplicationCard(application));
    });
  }

  function createApplicationCard(application) {
    const card = element('article', 'application-card');
    const main = element('div', 'application-main');
    const heading = element('div', 'application-card-heading');

    heading.append(
      element('h3', 'application-business-name', application.business_name)
    );

    heading.append(
      element(
        'span',
        `application-status status-${application.status}`,
        application.status
      )
    );

    main.append(heading);

    const metadata = element('div', 'application-meta');

    [
      application.contact_name,
      application.email,
      application.phone,
      `${application.city}, ${application.country}`,
      application.category.replaceAll('-', ' ')
    ].forEach(value => metadata.append(element('span', '', value || 'Not provided')));

    main.append(metadata);
    main.append(
      element('p', 'application-description', application.description)
    );

    const tags = element('div', 'application-extra');
    tags.append(
      element(
        'span',
        'application-tag',
        `Submitted ${formatDate(application.created_at)}`
      )
    );
    tags.append(
      element(
        'span',
        'application-tag verification-tag',
        `Verification: ${application.verification_status || 'unverified'}`
      )
    );

    if (application.website) {
      tags.append(
        element('span', 'application-tag', `Website: ${application.website}`)
      );
    }

    main.append(tags);

    const actions = element('div', 'application-actions');
    const button = element(
      'button',
      'review-button',
      application.status === 'pending' ? 'Review application →' : 'View details'
    );

    button.type = 'button';
    button.addEventListener('click', () => openReview(application));
    actions.append(button);

    card.append(main, actions);
    return card;
  }

  function openReview(application) {
    state.selected = application;

    $('#dialog-business-name').textContent =
      `${application.business_name} · ${application.city}, ${application.country}`;

    const details = [
      application.description,
      `Contact: ${application.contact_name}`,
      `Email: ${application.email}`,
      `Phone: ${application.phone}`,
      `Category: ${application.category.replaceAll('-', ' ')}`,
      `Submitted: ${formatDate(application.created_at)}`,
      `Current status: ${application.status}`,
      `Business verification: ${application.verification_status || 'unverified'}`
    ];

    if (application.website) details.push(`Website: ${application.website}`);
    if (application.review_note) details.push(`Review note: ${application.review_note}`);

    $('#dialog-description').textContent = details.join('\n\n');
    reviewDialog.hidden = false;

    $('.dialog-actions').hidden = application.status !== 'pending';
    $('#rejection-reason-wrap').hidden = true;
    $('#rejection-reason').value = '';
    $('#dialog-message').textContent = '';

    $('#close-dialog').focus();
  }

  function closeReview() {
    reviewDialog.hidden = true;
    state.selected = null;
    $('#dialog-message').textContent = '';
    $('#rejection-reason').value = '';
    $('#rejection-reason-wrap').hidden = true;
  }

  async function submitDecision(status, note = '') {
    if (!state.selected) return;

    const buttons = reviewDialog.querySelectorAll('button');
    buttons.forEach(button => {
      button.disabled = true;
    });

    $('#dialog-message').textContent = 'Saving review decision…';

    try {
      await api(
        `/applications/${encodeURIComponent(state.selected.id)}/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, ...(note ? { note } : {}) })
        }
      );

      closeReview();
      await refreshAll();
      setMessage(`Application successfully ${status}.`);
    } catch (error) {
      handleRequestError(error, $('#dialog-message'));
    } finally {
      buttons.forEach(button => {
        button.disabled = false;
      });
    }
  }

  loginForm.addEventListener('submit', async event => {
    event.preventDefault();
    loginMessage.textContent = '';
    loginButton.disabled = true;

    const form = new FormData(loginForm);

    try {
      const data = await api('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          password: form.get('password')
        })
      });

      loginForm.reset();
      showDashboard(data.admin);
      await refreshAll();
    } catch (error) {
      loginMessage.textContent = error.message;
    } finally {
      loginButton.disabled = false;
    }
  });

  $('#logout-button').addEventListener('click', async () => {
    const button = $('#logout-button');
    button.disabled = true;

    try {
      await api('/logout', { method: 'POST' });
      loginForm.reset();
      showLogin('You have signed out successfully.');
    } catch (error) {
      handleRequestError(error, dashboardMessage);
    } finally {
      button.disabled = false;
    }
  });

  $('#refresh-button').addEventListener('click', refreshAll);

  document.querySelectorAll('[data-status]').forEach(button => {
    button.addEventListener('click', () => {
      state.status = button.dataset.status;
      state.offset = 0;

      document.querySelectorAll('[data-status]').forEach(filter => {
        filter.classList.toggle('active', filter === button);
      });

      loadApplications();
    });
  });

  $('#application-search').addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      state.offset = 0;
      loadApplications();
    }, 350);
  });

  $('#previous-page').addEventListener('click', () => {
    state.offset = Math.max(0, state.offset - state.limit);
    loadApplications();
  });

  $('#next-page').addEventListener('click', () => {
    if (state.offset + state.limit < state.total) {
      state.offset += state.limit;
      loadApplications();
    }
  });

  $('#approve-application').addEventListener('click', () => {
    if (!state.selected) return;

    const confirmed = window.confirm(
      `Approve ${state.selected.business_name}? This does not automatically verify the business or publish a listing.`
    );

    if (confirmed) submitDecision('approved');
  });

  $('#reject-application').addEventListener('click', () => {
    $('.dialog-actions').hidden = true;
    $('#rejection-reason-wrap').hidden = false;
    $('#rejection-reason').focus();
  });

  $('#confirm-rejection').addEventListener('click', () => {
    const reason = $('#rejection-reason').value.trim();

    if (reason.length < 10) {
      $('#dialog-message').textContent =
        'Please enter a rejection reason of at least 10 characters.';
      return;
    }

    submitDecision('rejected', reason);
  });

  $('#close-dialog').addEventListener('click', closeReview);

  reviewDialog.addEventListener('click', event => {
    if (event.target === reviewDialog) closeReview();
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !reviewDialog.hidden) closeReview();
  });

  async function restoreSession() {
    try {
      const data = await api('/me');
      showDashboard(data.admin);
      await refreshAll();
    } catch (error) {
      if (error.status === 401) {
        showLogin();
      } else {
        showLogin('Unable to connect to MtaaLink. Please try again.');
      }
    }
  }

  restoreSession();
})();
