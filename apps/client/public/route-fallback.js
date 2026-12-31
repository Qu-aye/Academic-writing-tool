(function () {
  var validRoutes = [
    '/',
    '/features',
    '/about',
    '/contact',
    '/dashboard',
    '/dashboard/editor',
    '/dashboard/library',
    '/subscription',
  ];
  var rawPath = window.location.pathname;

  // Do not collapse a protocol-relative path such as //example.com.
  if (rawPath.indexOf('//') === 0) {
    return;
  }

  var path = rawPath.replace(/\/+$/, '') || '/';

  if (validRoutes.indexOf(path) === -1) {
    return;
  }

  var target = path + window.location.search + window.location.hash;
  window.location.replace('/?__route=' + encodeURIComponent(target));
})();