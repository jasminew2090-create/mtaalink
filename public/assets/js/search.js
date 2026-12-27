'use strict';

const params = new URLSearchParams(window.location.search);
const query = params.get('q') || '';
const location = params.get('location') || '';

document.getElementById('result-query').value = query;
document.getElementById('result-location').value = location;
document.getElementById('year').textContent = new Date().getFullYear();

const message = document.getElementById('empty-message');
if (query || location) {
  message.textContent = `You searched for "${query || 'services'}"${location ? ` in ${location}` : ''}. MtaaLink is preparing its provider directory. No unverified or invented providers are shown.`;
}

document.getElementById('results-search').addEventListener('submit', (event) => {
  event.preventDefault();
  const nextQuery = document.getElementById('result-query').value.trim();
  const nextLocation = document.getElementById('result-location').value.trim();
  const nextParams = new URLSearchParams({ q: nextQuery });
  if (nextLocation) nextParams.set('location', nextLocation);
  window.location.href = `/search?${nextParams.toString()}`;
});
