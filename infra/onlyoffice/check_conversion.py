"""Run on the VM with sudo: convert ONLYOFFICE's public sample, without user data."""

import base64
import hashlib
import hmac
import json
from pathlib import Path
import time
import urllib.parse
import urllib.request
import uuid


def read_env(path):
    return dict(line.split('=', 1) for line in Path(path).read_text().splitlines() if line and not line.startswith('#'))


def encode(value):
    return base64.urlsafe_b64encode(json.dumps(value, separators=(',', ':')).encode()).rstrip(b'=')


def convert(origin, payload):
    request = urllib.request.Request(
        origin + '/converter',
        data=json.dumps(payload).encode(),
        headers={'Content-Type': 'application/json', 'Accept': 'application/json'},
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def main():
    directory = Path('/opt/applyai-onlyoffice')
    config = read_env(directory / '.env')
    secret = read_env(directory / 'onlyoffice.env')['JWT_SECRET']
    origin = 'https://' + config['DOCS_HOSTNAME']
    payload = {
        'async': False,
        'filetype': 'docx',
        'outputtype': 'pdf',
        'key': 'applyai-public-sample-' + uuid.uuid4().hex,
        'url': 'https://static.onlyoffice.com/assets/docs/samples/demo.docx',
    }
    if convert(origin, payload).get('error') != -8:
        raise RuntimeError('Unsigned conversion was not rejected')
    print('[applyai-docs] Unsigned conversion rejected: OK', flush=True)

    now = int(time.time())
    claims = {**payload, 'iat': now, 'nbf': now - 5, 'exp': now + 180}
    message = encode({'alg': 'HS256', 'typ': 'JWT'}) + b'.' + encode(claims)
    signature = base64.urlsafe_b64encode(hmac.new(secret.encode(), message, hashlib.sha256).digest()).rstrip(b'=')
    result = convert(origin, {**payload, 'token': (message + b'.' + signature).decode()})
    if result.get('error') or result.get('endConvert') is not True:
        raise RuntimeError('Signed conversion failed; error code: ' + str(result.get('error')))
    download_url = result.get('fileUrl', '')
    expected = urllib.parse.urlparse(origin)
    actual = urllib.parse.urlparse(download_url)
    if actual.scheme != 'https' or actual.netloc != expected.netloc or actual.username or actual.password:
        raise RuntimeError('Conversion returned an unexpected download origin')
    with urllib.request.urlopen(download_url, timeout=30) as response:
        pdf = response.read(10 * 1024 * 1024 + 1)
    if not pdf.startswith(b'%PDF-') or len(pdf) > 10 * 1024 * 1024:
        raise RuntimeError('Conversion did not produce an expected PDF')
    print('[applyai-docs] Signed public DOCX -> PDF conversion: OK', flush=True)
    print('[applyai-docs] PDF download over trusted HTTPS: OK (' + str(len(pdf)) + ' bytes)', flush=True)
    print('[applyai-docs] No applicant files or private Firebase data were used.', flush=True)


if __name__ == '__main__':
    main()
