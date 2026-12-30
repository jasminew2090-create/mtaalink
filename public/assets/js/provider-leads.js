'use strict';
(() => {
  const content = document.querySelector('.provider-leads-content');
  const business = document.getElementById('provider-leads-business');
  const message = document.getElementById('provider-leads-message');
  const count = document.getElementById('provider-leads-count');
  const list = document.getElementById('provider-leads-list');
  const walletBalance = document.getElementById('provider-wallet-balance');
  const walletMessage = document.getElementById('provider-wallet-message');
  const buyButton = document.getElementById('provider-buy-credit');
  const paymentHistory = document.getElementById('provider-payment-history');
  const walletActivity = document.getElementById('provider-wallet-activity');
  let walletData = null;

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
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function renderWallet(data) {
    walletData = data;
    walletBalance.textContent = String(data.wallet.credits);
    const held = data.wallet.status === 'held';
    if (held) {
      walletMessage.textContent = data.wallet.holdReason || 'Your wallet is on hold. Contact MtaaLink support.';
    } else if (!data.paymentsEnabled) {
      walletMessage.textContent = 'Live checkout will appear here after MtaaLink production payments are securely configured.';
    } else {
      walletMessage.textContent = `One lead credit costs KES ${data.pricing.amountKes.toLocaleString('en-KE')}.`;
    }
    buyButton.disabled = !data.paymentsEnabled || held;
    buyButton.textContent = `Buy 1 lead credit · KES ${Number(data.pricing.amountKes).toLocaleString('en-KE')}`;
    paymentHistory.replaceChildren();
    if (!data.payments.length) {
      paymentHistory.append(make('p', '', 'No credit purchases yet.'));
      return;
    }
    paymentHistory.append(make('strong', '', 'Recent payments'));
    data.payments.forEach(payment => {
      const row = make('div', 'provider-payment-row');
      row.append(
        make('span', '', `${payment.credits} credit · ${new Date(payment.createdAt).toLocaleDateString()}`),
        make('span', '', `${payment.currency} ${(Number(payment.amountSubunits) / 100).toLocaleString('en-KE')} · ${payment.status.replaceAll('_', ' ')}`)
      );
      paymentHistory.append(row);
    });
    walletActivity.replaceChildren();
    walletActivity.append(make('strong', '', 'Credit activity'));
    if (!data.activity.length) walletActivity.append(make('p', '', 'No credit activity yet.'));
    data.activity.forEach(entry => {
      const row = make('div', 'provider-payment-row');
      const delta = Number(entry.creditsDelta);
      row.append(
        make('span', '', `${entry.description} · ${new Date(entry.createdAt).toLocaleDateString()}`),
        make('strong', '', `${delta > 0 ? '+' : ''}${delta} credit`)
      );
      walletActivity.append(row);
    });
  }

  async function loadWallet() {
    const data = await api('/api/provider/wallet');
    renderWallet(data);
  }

  function addContact(card, contact) {
    let panel = card.querySelector('.provider-lead-contact');
    if (!panel) {
      panel = make('section', 'provider-lead-contact');
      panel.setAttribute('aria-label', 'Unlocked customer contact details');
      card.append(panel);
    }
    panel.replaceChildren(make('strong', '', 'Customer contact details'));
    panel.append(
      make('p', '', `Name: ${contact.contactName}`),
      make('p', '', `Email: ${contact.contactEmail}`),
      make('p', '', `Phone: ${contact.contactPhone}`)
    );
    const phone = make('a', '', 'Call customer');
    phone.href = `tel:${contact.contactPhone.replace(/[^+0-9]/g, '')}`;
    panel.append(phone);
  }

  async function showContact(card, lead) {
    const response = await api(`/api/provider/leads/${encodeURIComponent(lead.id)}/contact`);
    addContact(card, response.contact);
  }

  function renderLead(lead) {
    const card = make('article', 'provider-lead-card');
    card.dataset.leadId = lead.id;
    const top = make('div', 'provider-lead-card-top');
    top.append(
      make('span', 'provider-lead-category', String(lead.category || '').replaceAll('-', ' ')),
      make('span', 'provider-lead-approved', 'Approved request')
    );
    const title = make('h3', '', lead.serviceTitle || 'Service request');
    const location = make('p', 'provider-lead-location', [lead.city, lead.country].filter(Boolean).join(', '));
    const description = make('p', 'provider-lead-description', lead.description || 'No additional details provided.');
    const bottom = make('div', 'provider-lead-card-bottom');
    const date = lead.createdAt ? new Date(lead.createdAt) : null;
    bottom.append(
      make('time', '', date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString() : 'Recently submitted'),
      make('span', 'provider-lead-protected', lead.isUnlocked ? 'Contact unlocked' : 'Contact details protected')
    );
    const actions = make('div', 'provider-lead-unlock');
    const button = make('button', 'button button-dark', lead.isUnlocked ? 'View unlocked contact' : 'Unlock contact · 1 credit');
    button.type = 'button';
    const resultMessage = make('span', 'provider-lead-locked', '');
    button.addEventListener('click', async () => {
      button.disabled = true;
      resultMessage.textContent = lead.isUnlocked ? 'Loading contact details…' : 'Securing your lead unlock…';
      try {
        if (!lead.isUnlocked) {
          const result = await api(`/api/provider/leads/${encodeURIComponent(lead.id)}/unlock`, {
            method: 'POST', body: '{}'
          });
          lead.isUnlocked = true;
          walletBalance.textContent = String(result.credits);
        }
        await showContact(card, lead);
        button.textContent = 'Contact unlocked';
        resultMessage.textContent = 'This lead is unlocked for your business.';
        await loadWallet();
      } catch (error) {
        resultMessage.textContent = error.message;
        button.disabled = false;
      }
    });
    actions.append(button, resultMessage);
    card.append(top, title, location, description, bottom, actions);
    return card;
  }

  async function loadLeads() {
    const data = await api('/api/provider/leads');
    if (!data.provider) throw new Error('We could not confirm your approved business profile.');
    business.textContent = `${data.provider.businessName}${data.provider.serviceName ? ` · ${data.provider.serviceName}` : ""} · ${data.provider.city}, ${data.provider.country}`;
    const leads = Array.isArray(data.leads) ? data.leads : [];
    count.textContent = `${leads.length} ${leads.length === 1 ? 'match' : 'matches'}`;
    list.replaceChildren(...leads.map(renderLead));
    message.hidden = leads.length > 0;
    message.textContent = leads.length ? '' : 'There are no matching approved requests right now. New opportunities will appear here when customer requests match your business.';
  }

  async function verifyCallbackPayment() {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get('reference') || params.get('trxref');
    if (!reference) return;
    walletMessage.textContent = 'Confirming your Paystack payment securely…';
    try {
      const result = await api(`/api/provider/payments/verify?reference=${encodeURIComponent(reference)}`);
      if (result.status === 'success') walletMessage.textContent = result.credited ? 'Payment verified. One lead credit has been added.' : 'Payment already verified. Your wallet is up to date.';
      else walletMessage.textContent = 'Paystack has not confirmed this payment yet. Your wallet has not been credited.';
      await loadWallet();
      history.replaceState({}, '', '/provider/leads');
    } catch (error) {
      walletMessage.textContent = error.message;
    }
  }

  buyButton.addEventListener('click', async () => {
    buyButton.disabled = true;
    walletMessage.textContent = 'Opening secure Paystack checkout…';
    try {
      const result = await api('/api/provider/wallet/checkout', { method: 'POST', body: '{}' });
      if (!result.authorizationUrl || !result.authorizationUrl.startsWith('https://checkout.paystack.com/')) {
        throw new Error('Paystack returned an invalid checkout address.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      walletMessage.textContent = error.message;
      buyButton.disabled = !walletData?.paymentsEnabled;
    }
  });

  async function initialize() {
    try {
      const identity = await api('/api/auth/me');
      if (identity.user.providerStatus !== 'approved') {
        message.textContent = 'The matching lead inbox is available to providers with an approved business application.';
        business.textContent = 'Your account does not currently have an approved provider application.';
        return;
      }
      await Promise.all([loadWallet(), loadLeads()]);
      await verifyCallbackPayment();
    } catch (error) {
      if (error.status === 401) {
        window.location.replace('/login');
        return;
      }
      message.hidden = false;
      message.textContent = error.message || 'We could not load matching requests. Please try again.';
    } finally {
      content.setAttribute('aria-busy', 'false');
    }
  }

  initialize();
})();
