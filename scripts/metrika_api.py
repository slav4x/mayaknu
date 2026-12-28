"""Shared authenticated transport for local Metrika scripts."""
import json
import os
import ssl
import sys
from http.client import HTTPSConnection
from pathlib import Path

CONFIG = Path(__file__).resolve().parents[1] / '.local/metrika.env'
COUNTER = 115193251


def load_token():
    if CONFIG.is_file():
        for line in CONFIG.read_text(encoding='utf-8').splitlines():
            key, _, value = line.partition('=')
            token = value.strip()
            if key.strip() == 'METRIKA_TOKEN' and token and token.isascii() and token.isprintable() and ' ' not in token:
                return token
    raise ValueError(f'Заполните METRIKA_TOKEN в {CONFIG} без кавычек.')


def api(token, path, method='GET', payload=None):
    context = ssl.create_default_context()
    if (sys.platform == 'darwin' and not context.get_ca_certs()
            and not os.getenv('SSL_CERT_FILE') and not os.getenv('SSL_CERT_DIR')):
        context.load_verify_locations(cafile='/etc/ssl/cert.pem')
    connection = HTTPSConnection('api-metrika.yandex.net', timeout=30, context=context)
    headers = {'Authorization': 'OAuth ' + token, 'Content-Type': 'application/json'}
    body = json.dumps(payload).encode() if payload is not None else None
    try:
        connection.request(method, path, body=body, headers=headers)
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            hint = {
                401: 'Проверьте OAuth-токен.',
                403: 'Проверьте права приложения и доступ к счётчику.',
                429: 'Достигнут лимит запросов. Повторите позже.',
            }.get(response.status, 'Проверьте настройки целей и повторите просмотр.')
            raise ValueError(f'Метрика вернула HTTP {response.status}. {hint}')
        return json.load(response)
    finally:
        connection.close()
