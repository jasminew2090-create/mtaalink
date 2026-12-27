'use strict';

const searchForm = document.getElementById('search-form');
const serviceInput = document.getElementById('service-search');
const locationInput = document.getElementById('location-search');

function searchMarketplace(term) {
  const query = String(term || '').trim();
  const location = String(locationInput.value || '').trim();

  if (!query) {
    serviceInput.focus();
    return;
  }

  const params = new URLSearchParams({ q: query });
  if (location) params.set('location', location);

  window.location.href = `/search?${params.toString()}`;
}

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  searchMarketplace(serviceInput.value);
});

document.querySelectorAll('[data-search]').forEach((button) => {
  button.addEventListener('click', () => {
    searchMarketplace(button.dataset.search);
  });
});

const menuButton = document.querySelector('.mobile-menu');
const navigation = document.querySelector('.main-nav');
const headerActions = document.querySelector('.header-actions');

menuButton.addEventListener('click', () => {
  const isOpen = menuButton.getAttribute('aria-expanded') === 'true';
  menuButton.setAttribute('aria-expanded', String(!isOpen));

  navigation.classList.toggle('mobile-open', !isOpen);
  headerActions.classList.toggle('mobile-open', !isOpen);
});

document.querySelectorAll('.main-nav a, .header-actions a').forEach((link) => {
  link.addEventListener('click', () => {
    menuButton.setAttribute('aria-expanded', 'false');
    navigation.classList.remove('mobile-open');
    headerActions.classList.remove('mobile-open');
  });
});

document.getElementById('year').textContent = new Date().getFullYear();
