'use strict';
const form = document.getElementById('results-search');
const queryInput = document.getElementById('result-query');
const categoryInput = document.getElementById('result-category');
const locationInput = document.getElementById('result-location');
const results = document.getElementById('provider-results');
const message = document.getElementById('results-message');
const count = document.getElementById('results-count');
const pagination = document.getElementById('pagination');
const previous = document.getElementById('previous-page');
const next = document.getElementById('next-page');
const pageIndicator = document.getElementById('page-indicator');
const section = document.querySelector('.directory-results');
let currentPage = 1;
let totalPages = 0;
let controller;

function readFilters() {
  return { q: queryInput.value.trim(), category: categoryInput.value, location: locationInput.value.trim() };
}
function updateUrl(values, page) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); });
  if (page > 1) params.set('page', String(page));
  history.replaceState({}, '', params.toString() ? `/search?${params}` : '/search');
}
function createCard(provider) {
  const card = document.createElement('article');
  card.className = 'provider-card';
  const category = document.createElement('span');
  category.className = 'provider-category';
  category.textContent = String(provider.category || 'local-business').replaceAll('-', ' ');
  const name = document.createElement('h3');
  name.textContent = provider.businessName || 'Local business';
  const serviceName = document.createElement('p');
  serviceName.className = 'provider-service-name';
  serviceName.textContent = provider.serviceName || '';
  const place = document.createElement('p');
  place.className = 'provider-location';
  place.textContent = [provider.city, provider.country].filter(Boolean).join(', ');
  const description = document.createElement('p');
  description.className = 'provider-description';
  description.textContent = provider.description || '';
  const status = document.createElement('span');
  status.className = provider.verificationStatus === 'verified' ? 'provider-status is-verified' : 'provider-status';
  status.textContent = provider.verificationStatus === 'verified' ? '✓ Verified business' : 'Approved listing · Not verified';
  card.append(category, name);
  if (serviceName.textContent) card.append(serviceName);
  card.append(place, description, status);
  if (provider.website) {
    try {
      const url = new URL(provider.website);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        const link = document.createElement('a');
        link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.className = 'provider-website'; link.textContent = 'Visit website ↗';
        card.append(link);
      }
    } catch {}
  }
  return card;
}
async function loadProviders(page = 1) {
  if (controller) controller.abort();
  controller = new AbortController();
  const selected = readFilters();
  currentPage = page;
  updateUrl(selected, page);
  section.setAttribute('aria-busy', 'true');
  message.hidden = false;
  message.textContent = 'Finding approved businesses…';
  results.replaceChildren();
  count.textContent = '';
  pagination.hidden = true;
  const params = new URLSearchParams({ page: String(page) });
  Object.entries(selected).forEach(([key, value]) => { if (value) params.set(key, value); });
  try {
    const response = await fetch(`/api/providers?${params}`, {
      headers: { Accept: 'application/json' }, signal: controller.signal
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Directory request failed');
    const providers = Array.isArray(body.providers) ? body.providers : [];
    totalPages = body.pagination?.pages || 0;
    const total = body.pagination?.total || 0;
    count.textContent = `${total} ${total === 1 ? 'business' : 'businesses'}`;
    if (!providers.length) {
      message.textContent = selected.q || selected.category || selected.location
        ? 'No approved businesses match those filters yet. Try another service or location.'
        : 'No approved businesses are listed yet. Please check back soon.';
      return;
    }
    message.hidden = true;
    const fragment = document.createDocumentFragment();
    providers.forEach(provider => fragment.append(createCard(provider)));
    results.append(fragment);
    if (totalPages > 1) {
      pagination.hidden = false;
      previous.disabled = page <= 1;
      next.disabled = page >= totalPages;
      pageIndicator.textContent = `Page ${page} of ${totalPages}`;
    }
  } catch (error) {
    if (error.name !== 'AbortError') message.textContent = 'We could not load the directory right now. Please try again.';
  } finally {
    if (!controller.signal.aborted) section.setAttribute('aria-busy', 'false');
  }
}
form.addEventListener('submit', event => { event.preventDefault(); loadProviders(1); });
previous.addEventListener('click', () => loadProviders(Math.max(1, currentPage - 1)));
next.addEventListener('click', () => loadProviders(Math.min(totalPages, currentPage + 1)));
const initial = new URLSearchParams(window.location.search);
queryInput.value = initial.get('q') || '';
categoryInput.value = initial.get('category') || '';
locationInput.value = initial.get('location') || '';
document.getElementById('year').textContent = new Date().getFullYear();
const initialPage = Number(initial.get('page') || 1);
loadProviders(Number.isInteger(initialPage) && initialPage > 0 ? initialPage : 1);
