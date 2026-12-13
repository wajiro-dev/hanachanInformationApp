/**
 * 旧 URL(CloudFront 標準 URL)から新ホスト名へのリダイレクトを行う、viewer-request 用の関数コードを返す。
 * ES5 の範囲で書く(CloudFront Functions の JS 1.0 でも動かすため)。
 * ホスト名は検証済みの値だけを渡すこと。JSON として埋め込むため、コード注入にはならない。
 */
export function redirectFunctionCode(hostName: string): string {
  return `var TARGET_HOST = ${JSON.stringify(hostName.toLowerCase())};

function safe(text) {
  return String(text).replace(/[^A-Za-z0-9\\-._~%!$'()*+,;=:@\\/]/g, function (c) {
    return encodeURIComponent(c);
  });
}

function buildQuery(querystring) {
  var parts = [];
  for (var name in querystring) {
    var entry = querystring[name];
    var values = entry.multiValue || [entry];
    for (var i = 0; i < values.length; i++) {
      var value = values[i].value;
      parts.push(value === '' ? safe(name) : safe(name) + '=' + safe(value));
    }
  }
  return parts.join('&');
}

function handler(event) {
  var request = event.request;
  var host = request.headers.host ? String(request.headers.host.value).toLowerCase() : '';
  if (host === TARGET_HOST) return request;

  var query = buildQuery(request.querystring || {});
  var location = 'https://' + TARGET_HOST + safe(request.uri) + (query === '' ? '' : '?' + query);
  var permanent = request.method === 'GET' || request.method === 'HEAD';
  return {
    statusCode: permanent ? 301 : 308,
    statusDescription: permanent ? 'Moved Permanently' : 'Permanent Redirect',
    headers: {
      location: { value: location },
      'cache-control': { value: 'no-store' },
    },
  };
}
`;
}
