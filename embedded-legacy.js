// Presentation only: business logic and data remain exactly the same.
if (new URLSearchParams(location.search).get('embedded') === '1') {
  document.documentElement.classList.add('embedded-legacy');
}
