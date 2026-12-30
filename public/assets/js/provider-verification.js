'use strict';
(() => {
  const business = document.getElementById('provider-verification-business');
  const status = document.getElementById('provider-verification-status');
  const message = document.getElementById('provider-verification-message');
  const form = document.getElementById('provider-verification-form');
  const evidenceList = document.getElementById('provider-evidence-list');

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function renderEvidence(items) {
    evidenceList.replaceChildren();
    if (!items.length) {
      evidenceList.append(make('p', '', 'You have not submitted any evidence details yet.'));
      return;
    }
    items.forEach(item => {
      const card = make('article', 'provider-evidence-card');
      card.append(
        make('h3', '', item.title),
        make('p', 'provider-evidence-state', String(item.status || 'pending').replaceAll('_', ' ')),
        make('p', '', String(item.evidence_type || '').replaceAll('_', ' ')),
        make('p', '', item.description)
      );
      if (item.review_note) card.append(make('p', '', `Reviewer feedback: ${item.review_note}`));
      if (item.created_at) card.append(make('p', '', `Submitted: ${new Date(item.created_at).toLocaleString()}`));
      evidenceList.append(card);
    });
  }

  async function load() {
    try {
      const data = await api('/api/provider/verification');
      business.textContent = data.application.businessName;
      status.textContent = `Application: ${data.application.status.replaceAll('_', ' ')} · Verification: ${data.application.verificationStatus.replaceAll('_', ' ')}`;
      if (data.application.status !== 'approved') {
        message.textContent = 'Your service-provider application must be approved before verification can proceed.';
      } else if (data.application.verificationStatus !== 'in_review') {
        message.textContent = 'Your provider verification review has not been opened yet. An administrator must start the review before you can submit evidence details.';
      } else {
        message.textContent = 'Your business is under verification review. Submit relevant evidence details below; an administrator will review each submission.';
        form.hidden = false;
      }
      renderEvidence(Array.isArray(data.evidence) ? data.evidence : []);
    } catch (error) {
      if (error.status === 401) {
        window.location.replace('/login');
        return;
      }
      message.textContent = error.message;
      form.hidden = true;
      evidenceList.replaceChildren(make('p', '', 'Evidence records could not be loaded.'));
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    message.textContent = 'Submitting evidence details…';
    try {
      await api('/api/provider/verification/evidence', {
        method: 'POST',
        body: JSON.stringify({
          evidenceType: document.getElementById('provider-evidence-type').value,
          title: document.getElementById('provider-evidence-title').value,
          description: document.getElementById('provider-evidence-description').value
        })
      });
      form.reset();
      await load();
      message.textContent = 'Your evidence details were submitted for administrator review.';
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  load();
})();
