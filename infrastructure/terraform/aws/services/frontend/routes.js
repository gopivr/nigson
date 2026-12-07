function handler(event) {
  var request = event.request;
  var uri = request.uri;
  // www.<zone> (prod) is an alias that redirects to the apex, keeping path and query.
  var host = request.headers && request.headers.host ? request.headers.host.value : '';
  if (host.indexOf('www.') === 0) {
    var query = [];
    var params = request.querystring || {};
    for (var name in params) {
      var values = params[name].multiValue ? params[name].multiValue : [params[name]];
      for (var i = 0; i < values.length; i++) query.push(name + (values[i].value === '' ? '' : '=' + values[i].value));
    }
    return { statusCode: 301, statusDescription: 'Moved Permanently', headers: {
      location: { value: 'https://' + host.substring(4) + uri + (query.length ? '?' + query.join('&') : '') },
      'cache-control': { value: 'max-age=3600' } } };
  }
  if (/^\/(internal|actuator)(\/|$)/.test(uri)) {
    return { statusCode: 403, statusDescription: 'Forbidden', headers: { 'cache-control': { value: 'no-store' } } };
  }
  // Page images ship with a .webp sibling (the release build enforces it); browsers that accept
  // WebP get it under the original URL, so CMS content that names .png/.jpg needs no change.
  if (uri.indexOf('/assets/') === 0 && /\.(png|jpe?g)$/i.test(uri)) {
    var accept = request.headers && request.headers.accept ? request.headers.accept.value : '';
    if (accept.indexOf('image/webp') !== -1) request.uri = uri.replace(/\.(png|jpe?g)$/i, '.webp');
    return request;
  }
  // Only SPA navigation gets index.html. Missing remote entries/assets retain real errors.
  if (uri.indexOf('/remotes/') !== 0 && uri.indexOf('/assets/') !== 0 && uri.split('/').pop().indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}
