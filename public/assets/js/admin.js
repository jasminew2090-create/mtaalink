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
    searchTimer: null,
    verificationStatus: 'unverified',
    verificationOffset: 0,
    verificationLimit: 25,
    verificationTotal: 0,
    verificationApplications: [],
    selectedVerification: null,
    verificationListRequestId: 0,
    verificationDetailsRequestId: 0,
    verificationDialogReturnFocus: null,
    verificationSearchTimer: null
  };

  const loginView = $('#login-view');
  const dashboardView = $('#dashboard-view');
  const loginForm = $('#login-form');
  const loginMessage = $('#login-message');
  const loginButton = $('#login-button');
  const dashboardMessage = $('#dashboard-message');
  const applicationsList = $('#applications-list');
  const reviewDialog = $('#review-dialog');
  const verificationDialog = $('#verification-dialog');
  const verificationList = $('#verification-list');
  const verificationMessage = $('#verification-message');
  const verificationDialogMessage = $('#verification-dialog-message');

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
    verificationDialog.hidden = true;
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
    await Promise.all([loadStats(), loadApplications(), loadVerificationStats(), loadNotifications()]);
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
      application.category,
      application.service_name || ''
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
      `Category: ${application.category}`,
      `Services or products: ${application.service_name || application.business_name}`,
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


  /* Business verification workspace */

  function switchWorkspace(name, loadData = true) {
    const applications = $('#applications');
    const verification = $('#verification');

    applications.hidden = name !== 'applications';
    verification.hidden = name !== 'verification';

    document.querySelectorAll('.admin-nav-link').forEach(link => {
      link.classList.toggle(
        'active',
        link.getAttribute('href') === `#${name}`
      );
    });

    if (name === 'verification' && loadData) {
      loadVerificationStats();
      loadVerificationApplications();
    }
  }

  function restoreInitialWorkspace() {
    const initialWorkspace = window.location.hash === '#verification'
      ? 'verification'
      : 'applications';

    switchWorkspace(initialWorkspace, false);
    return initialWorkspace;
  }

  async function loadVerificationStats() {
    try {
      const data = await api('/verification/stats');

      $('#verification-count-unverified').textContent =
        data.counts.unverified;
      $('#verification-count-in-review').textContent =
        data.counts.in_review;
      $('#verification-count-verified').textContent =
        data.counts.verified;
      $('#verification-count-rejected').textContent =
        data.counts.rejected;
    } catch (error) {
      handleRequestError(error, verificationMessage);
    }
  }

  async function loadVerificationApplications() {
    const requestId = ++state.verificationListRequestId;

    verificationList.replaceChildren();
    verificationList.append(
      element('div', 'loading-state', 'Loading approved businesses…')
    );

    const query = new URLSearchParams({
      status: state.verificationStatus,
      limit: String(state.verificationLimit),
      offset: String(state.verificationOffset)
    });

    const search = $('#verification-search').value.trim();
    if (search) query.set('search', search);

    try {
      const data = await api(`/verification?${query}`);

      if (requestId !== state.verificationListRequestId) return;

      state.verificationApplications = data.applications;
      state.verificationTotal = data.pagination.count;

      renderVerificationApplications();
    } catch (error) {
      if (requestId !== state.verificationListRequestId) return;

      verificationList.replaceChildren();
      handleRequestError(error, verificationMessage);
    }
  }

  function renderVerificationApplications() {
    verificationList.replaceChildren();

    const applications = state.verificationApplications;
    const total = state.verificationTotal;

    $('#verification-results-count').textContent =
      `${total} approved business${total === 1 ? '' : 'es'}`;

    const start = total === 0 ? 0 : state.verificationOffset + 1;
    const end = Math.min(
      state.verificationOffset + applications.length,
      total
    );

    $('#verification-pagination-info').textContent =
      `Showing ${start}–${end} of ${total}`;

    $('#verification-previous-page').disabled =
      state.verificationOffset === 0;

    $('#verification-next-page').disabled =
      state.verificationOffset + state.verificationLimit >= total;

    if (applications.length === 0) {
      verificationList.append(
        element(
          'div',
          'empty-state',
          'No approved businesses match this verification filter.'
        )
      );
      return;
    }

    applications.forEach(application => {
      verificationList.append(createVerificationCard(application));
    });
  }

  function createVerificationCard(application) {
    const card = element('article', 'application-card');
    const main = element('div', 'application-main');
    const heading = element('div', 'application-card-heading');

    heading.append(
      element(
        'h3',
        'application-business-name',
        application.business_name
      )
    );

    const status = application.verification_status || 'unverified';

    heading.append(
      element(
        'span',
        `application-status verification-status-${status.replaceAll('_', '-')}`,
        status.replaceAll('_', ' ')
      )
    );

    main.append(heading);

    const metadata = element('div', 'application-meta');

    [
      application.contact_name,
      application.email,
      application.phone,
      `${application.city}, ${application.country}`,
      application.category,
      application.service_name || ''
    ].forEach(value => {
      metadata.append(element('span', '', value || 'Not provided'));
    });

    main.append(metadata);

    const tags = element('div', 'application-extra');

    tags.append(
      element('span', 'application-tag', 'Application: approved')
    );

    tags.append(
      element('span', 'application-tag', `Submitted ${formatDate(application.created_at)}`)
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
      ({
        unverified: 'Start review →',
        in_review: 'Continue review →',
        verified: 'View verification →',
        rejected: 'View decision →'
      }[status] || 'View details →')
    );

    button.type = 'button';
    button.addEventListener('click', () => openVerification(application));

    actions.append(button);
    card.append(main, actions);

    return card;
  }

  async function openVerification(application) {
    state.verificationDialogReturnFocus = document.activeElement;
    state.selectedVerification = application;

    verificationDialog.hidden = false;
    verificationDialogMessage.textContent = '';

    $('#verification-business-name').textContent =
      `${application.business_name} · ${application.city}, ${application.country}`;

    $('#verification-business-details').textContent =
      `Contact: ${application.contact_name}\n` +
      `Email: ${application.email}\n` +
      `Phone: ${application.phone}\n` +
      `Category: ${application.category}\n` +
      `Services or products: ${application.service_name || application.business_name}\n` +
      `Application status: Approved\n` +
      `Verification status: ${application.verification_status}`;

    $('#verification-dialog-title').textContent =
      ({
        unverified: 'Business verification',
        in_review: 'Business verification review',
        verified: 'Verified business',
        rejected: 'Verification rejected'
      }[application.verification_status] || 'Business verification');

    $('#close-verification-dialog').focus();

    await loadVerificationDetails();
  }

  async function loadVerificationDetails() {
    if (!state.selectedVerification) return;

    const id = state.selectedVerification.id;
    const requestId = ++state.verificationDetailsRequestId;

    try {
      const data = await api(
        `/applications/${encodeURIComponent(id)}/verification`
      );

      if (
        requestId !== state.verificationDetailsRequestId ||
        !state.selectedVerification ||
        state.selectedVerification.id !== id ||
        verificationDialog.hidden
      ) return null;

      state.selectedVerification = data.application;

      const status = data.application.verification_status;

      $('#verification-dialog-title').textContent = ({
        unverified: 'Business verification',
        in_review: 'Business verification review',
        verified: 'Verified business',
        rejected: 'Verification rejected'
      }[status] || 'Business verification');

      $('#verification-business-name').textContent =
        `${data.application.business_name} · ${data.application.city}, ${data.application.country}`;

      $('#verification-business-details').textContent =
        `Contact: ${data.application.contact_name}\n` +
        `Email: ${data.application.email}\n` +
        `Phone: ${data.application.phone}\n` +
        `Category: ${data.application.category}\n` +
        `Services or products: ${data.application.service_name || data.application.business_name}\n` +
        `Application status: ${data.application.status}\n` +
        `Verification status: ${status}`;

      $('#verification-start-wrap').hidden = status !== 'unverified';

      $('#verification-review-content').hidden =
        status === 'unverified';

      $('#verification-evidence-form').hidden =
        status !== 'in_review';

      $('.verification-final-section').hidden =
        status !== 'in_review';

      renderVerificationEvidence(data.evidence);
      renderVerificationHistory(data.history);

      return data;
    } catch (error) {
      if (
        requestId === state.verificationDetailsRequestId &&
        state.selectedVerification &&
        state.selectedVerification.id === id &&
        !verificationDialog.hidden
      ) {
        handleRequestError(error, verificationDialogMessage);
      }
      return null;
    }
  }

  function renderVerificationEvidence(records) {
    const container = $('#verification-evidence-list');
    container.replaceChildren();

    const sourceLabels = {
      provider_submitted: 'Submitted by provider',
      admin_checked: 'Checked by administrator',
      third_party_reference:
        'Third-party reference (recorded by administrator; not independently verified)'
    };

    if (records.length === 0) {
      container.append(
        element('div', 'empty-state', 'No evidence records have been added yet.')
      );
      return;
    }

    records.forEach(record => {
      const card = element('article', 'evidence-card');
      const heading = element('div', 'evidence-card-heading');

      heading.append(
        element('h4', '', record.title)
      );

      heading.append(
        element(
          'span',
          `application-status evidence-status-${record.status}`,
          record.status
        )
      );

      card.append(heading);

      card.append(
        element('p', 'evidence-description', record.description)
      );

      const metadata = element('div', 'evidence-card-meta');

      metadata.append(
        element('span', '', `Type: ${record.evidence_type.replaceAll('_', ' ')}`)
      );

      metadata.append(
        element('span', '', `Source: ${sourceLabels[record.source] || 'Source not specified'}`)
      );

      metadata.append(
        element('span', '', `Recorded: ${formatDate(record.created_at)}`)
      );

      card.append(metadata);

      if (record.review_note) {
        card.append(
          element('p', 'evidence-review-note', `Review note: ${record.review_note}`)
        );
      }

      if (
        state.selectedVerification.verification_status === 'in_review' &&
        record.status === 'pending'
      ) {
        const actions = element('div', 'evidence-card-actions');

        const accept = element('button', 'button approve-button', 'Accept evidence');
        accept.type = 'button';
        accept.addEventListener('click', event =>
          reviewEvidenceRecord(record, 'accepted', event.currentTarget)
        );

        const reject = element('button', 'button reject-button', 'Reject evidence');
        reject.type = 'button';
        reject.addEventListener('click', event =>
          reviewEvidenceRecord(record, 'rejected', event.currentTarget)
        );

        actions.append(accept, reject);
        card.append(actions);
      }

      container.append(card);
    });
  }

  function renderVerificationHistory(records) {
    const container = $('#verification-history-list');
    container.replaceChildren();

    if (records.length === 0) {
      container.append(
        element('div', 'empty-state', 'No verification history recorded yet.')
      );
      return;
    }

    records.forEach(record => {
      const item = element('article', 'history-entry');

      item.append(
        element(
          'strong',
          '',
          record.event_type.replaceAll('_', ' ')
        )
      );

      item.append(
        element(
          'p',
          '',
          record.note
        )
      );

      const actorLabel = record.actor_type === 'provider'
        ? `Provider submission · ${record.actor_email || 'provider'}`
        : `Administrator · ${record.actor_email || 'administrator'}`;
      item.append(element('time', '', `${actorLabel} · ${formatDate(record.created_at)}`));

      if (record.from_status || record.to_status) {
        item.append(
          element(
            'span',
            'history-status',
            `${record.from_status || 'New'} → ${record.to_status || 'Recorded'}`
          )
        );
      }

      container.append(item);
    });
  }

  async function startVerificationReview() {
    if (!state.selectedVerification) return;

    if (!window.confirm(
      `Start verification review for ${state.selectedVerification.business_name}?`
    )) return;

    const button = $('#start-verification');
    button.disabled = true;

    try {
      await api(
        `/applications/${encodeURIComponent(state.selectedVerification.id)}/verification/start`,
        { method: 'POST' }
      );

      state.verificationStatus = 'in_review';
      state.verificationOffset = 0;

      document.querySelectorAll('[data-verification-status]').forEach(filter => {
        filter.classList.toggle(
          'active',
          filter.dataset.verificationStatus === 'in_review'
        );
      });

      await Promise.all([
        loadVerificationDetails(),
        loadVerificationStats(),
        loadVerificationApplications()
      ]);

      verificationDialogMessage.textContent =
        'Verification review has started.';
    } catch (error) {
      handleRequestError(error, verificationDialogMessage);
    } finally {
      button.disabled = false;
    }
  }

  async function addVerificationEvidence(event) {
    event.preventDefault();

    if (!state.selectedVerification) return;

    const button = $('#add-evidence-button');
    const form = $('#verification-evidence-form');
    const values = new FormData(form);

    const payload = {
      evidenceType: values.get('evidenceType'),
      title: values.get('title'),
      description: values.get('description'),
      source: values.get('source')
    };

    button.disabled = true;
    verificationDialogMessage.textContent = 'Saving evidence record…';

    try {
      await api(
        `/applications/${encodeURIComponent(state.selectedVerification.id)}/verification/evidence`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );

      form.reset();

      await Promise.all([
        loadVerificationDetails(),
        loadVerificationStats()
      ]);

      verificationDialogMessage.textContent =
        'Evidence record added successfully.';
    } catch (error) {
      handleRequestError(error, verificationDialogMessage);
    } finally {
      button.disabled = false;
    }
  }

  async function reviewEvidenceRecord(record, decision, clickedButton) {
    if (!state.selectedVerification || !clickedButton || clickedButton.disabled) return;

    let note = '';

    if (decision === 'accepted') {
      if (!window.confirm(`Accept "${record.title}" as reviewed evidence?`)) {
        return;
      }
    } else {
      note = window.prompt(
        'Enter the reason for rejecting this evidence (at least 10 characters):'
      );

      if (note === null) return;

      note = note.trim();

      if (note.length < 10) {
        verificationDialogMessage.textContent =
          'A rejection reason of at least 10 characters is required.';
        return;
      }
    }

    const actionButtons = clickedButton
      .closest('.evidence-card')
      .querySelectorAll('button');

    actionButtons.forEach(button => {
      button.disabled = true;
    });

    verificationDialogMessage.textContent = 'Saving evidence decision…';

    try {
      await api(
        `/applications/${encodeURIComponent(state.selectedVerification.id)}/verification/evidence/${encodeURIComponent(record.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: decision,
            ...(note ? { note } : {})
          })
        }
      );

      await Promise.all([
        loadVerificationDetails(),
        loadVerificationStats()
      ]);

      verificationDialogMessage.textContent =
        `Evidence ${decision}.`;
    } catch (error) {
      handleRequestError(error, verificationDialogMessage);
    } finally {
      actionButtons.forEach(button => {
        button.disabled = false;
      });
    }
  }

  async function finalizeVerification(status) {
    if (!state.selectedVerification) return;

    const note = $('#verification-final-note').value.trim();

    if (note.length < 10) {
      verificationDialogMessage.textContent =
        'Please provide a reviewer note of at least 10 characters.';
      return;
    }

    const action = status === 'verified'
      ? 'mark this business as verified'
      : 'reject business verification';

    if (!window.confirm(
      `Are you sure you want to ${action} for ${state.selectedVerification.business_name}?`
    )) return;

    const buttons = verificationDialog.querySelectorAll('button');
    buttons.forEach(button => {
      button.disabled = true;
    });

    verificationDialogMessage.textContent =
      'Saving the final verification decision…';

    try {
      await api(
        `/applications/${encodeURIComponent(state.selectedVerification.id)}/verification/status`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, note })
        }
      );

      state.verificationDetailsRequestId += 1;
      verificationDialog.hidden = true;
      state.selectedVerification = null;
      $('#verification-final-note').value = '';

      await Promise.all([
        loadVerificationStats(),
        loadVerificationApplications()
      ]);

      verificationMessage.textContent =
        `Business verification ${status}.`;
    } catch (error) {
      handleRequestError(error, verificationDialogMessage);
    } finally {
      buttons.forEach(button => {
        button.disabled = false;
      });
    }
  }

  function closeVerificationDialog() {
    state.verificationDetailsRequestId += 1;
    verificationDialog.hidden = true;
    state.selectedVerification = null;
    verificationDialogMessage.textContent = '';
    $('#verification-final-note').value = '';

    const returnFocus = state.verificationDialogReturnFocus;
    state.verificationDialogReturnFocus = null;

    if (returnFocus && returnFocus.isConnected) {
      returnFocus.focus();
    }
  }

  /* Navigation and verification controls. */

  $('.admin-nav-link[href="#applications"]').addEventListener('click', event => {
    event.preventDefault();
    switchWorkspace('applications');
  });

  $('#verification-nav-link').addEventListener('click', event => {
    event.preventDefault();
    switchWorkspace('verification');
  });

  $('#verification-refresh').addEventListener('click', async () => {
    await Promise.all([
      loadVerificationStats(),
      loadVerificationApplications()
    ]);
  });

  document.querySelectorAll('[data-verification-status]').forEach(button => {
    button.addEventListener('click', () => {
      state.verificationStatus = button.dataset.verificationStatus;
      state.verificationOffset = 0;

      document.querySelectorAll('[data-verification-status]').forEach(filter => {
        filter.classList.toggle('active', filter === button);
      });

      loadVerificationApplications();
    });
  });

  $('#verification-search').addEventListener('input', () => {
    clearTimeout(state.verificationSearchTimer);

    state.verificationSearchTimer = setTimeout(() => {
      state.verificationOffset = 0;
      loadVerificationApplications();
    }, 350);
  });

  $('#verification-previous-page').addEventListener('click', () => {
    state.verificationOffset = Math.max(
      0,
      state.verificationOffset - state.verificationLimit
    );

    loadVerificationApplications();
  });

  $('#verification-next-page').addEventListener('click', () => {
    if (
      state.verificationOffset + state.verificationLimit <
      state.verificationTotal
    ) {
      state.verificationOffset += state.verificationLimit;
      loadVerificationApplications();
    }
  });

  $('#start-verification').addEventListener('click', startVerificationReview);

  $('#verification-evidence-form').addEventListener(
    'submit',
    addVerificationEvidence
  );

  $('#confirm-verification').addEventListener('click', () => {
    finalizeVerification('verified');
  });

  $('#reject-verification').addEventListener('click', () => {
    finalizeVerification('rejected');
  });

  $('#close-verification-dialog').addEventListener(
    'click',
    closeVerificationDialog
  );

  verificationDialog.addEventListener('click', event => {
    if (event.target === verificationDialog) {
      closeVerificationDialog();
    }
  });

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
      const initialWorkspace = restoreInitialWorkspace();
      await refreshAll();
      await loadNotifications();
      if (initialWorkspace === 'verification') {
        await loadVerificationApplications();
      }
      await openNotificationTarget();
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
    if (event.key === 'Escape' && !reviewDialog.hidden) {
      closeReview();
    }

    if (event.key === 'Escape' && !verificationDialog.hidden) {
      closeVerificationDialog();
    }

    if (event.key === 'Tab' && !verificationDialog.hidden) {
      const dialog = verificationDialog.querySelector('[role="dialog"]');
      const focusable = Array.from(dialog.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )).filter(element => element.getClientRects().length > 0);

      if (focusable.length === 0) {
        event.preventDefault();
        $('#close-verification-dialog').focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && (
        document.activeElement === first ||
        !dialog.contains(document.activeElement)
      )) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (
        document.activeElement === last ||
        !dialog.contains(document.activeElement)
      )) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  function notificationElement(item) {
    const link = element('a', 'notification-item', '');
    link.href = item.href;
    if (!item.read_at) link.classList.add('is-unread');
    link.append(element('strong', 'notification-title', item.title), element('span', 'notification-message', item.message), element('time', 'notification-time', formatDate(item.created_at)));
    link.addEventListener('click', async event => {
      event.preventDefault();
      try { await api(`/notifications/${encodeURIComponent(item.id)}/read`, { method: 'PATCH' }); } catch (error) { setMessage(error.message); return; }
      window.location.href = link.href;
    });
    return link;
  }

  async function loadNotifications() {
    const list = $('#admin-notification-list');
    if (!list) return;
    try {
      const data = await api('/notifications');
      $('#admin-notification-count').textContent = `${data.unreadCount} unread`;
      list.replaceChildren();
      if (!data.notifications.length) { list.append(element('p', 'notification-empty', 'No administrator actions are waiting for your attention.')); return; }
      data.notifications.forEach(item => list.append(notificationElement(item)));
    } catch (error) { handleRequestError(error, dashboardMessage); }
  }

  $('#admin-notification-read-all')?.addEventListener('click', async () => {
    try { await api('/notifications/read-all', { method: 'PATCH', body: '{}' }); await loadNotifications(); }
    catch (error) { setMessage(error.message); }
  });

  async function openNotificationTarget() {
    const params = new URLSearchParams(window.location.search);
    const applicationId = params.get('application');
    const verificationId = params.get('verification');
    try {
      if (applicationId && /^[0-9a-f-]{36}$/i.test(applicationId)) {
        const data = await api(`/applications/${encodeURIComponent(applicationId)}`);
        openReview(data.application);
      } else if (verificationId && /^[0-9a-f-]{36}$/i.test(verificationId)) {
        const data = await api(`/applications/${encodeURIComponent(verificationId)}/verification`);
        await openVerification(data.application);
      }
    } catch (error) { setMessage(error.message || 'The notification record could not be opened.'); }
  }

  async function restoreSession() {
    try {
      const data = await api('/me');
      showDashboard(data.admin);
      const initialWorkspace = restoreInitialWorkspace();
      await refreshAll();
      if (initialWorkspace === 'verification') {
        await loadVerificationApplications();
      }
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
