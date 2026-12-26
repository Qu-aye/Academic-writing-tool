(function () {
  var validRoutes = [
    '/',
    '/features',
    '/about',
    '/contact',
    '/dashboard',
    '/dashboard/editor',
    '/subscription',
  ];
  var path = window.location.pathname.replace(/\/+$/, '') || '/';

  if (validRoutes.indexOf(path) === -1) {
    return;
  }

  var target = path + window.location.search + window.location.hash;
  window.location.replace('/?__route=' + encodeURIComponent(target));
})();
