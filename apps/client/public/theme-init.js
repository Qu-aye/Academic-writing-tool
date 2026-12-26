(function () {
  var stored = null;
  try {
    stored = localStorage.getItem('seworna-theme');
  } catch (error) {
    stored = null;
  }
  var theme =
    stored || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
})();
