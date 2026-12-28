#!/usr/bin/env python3
"""Preview or sync Mayaknu JavaScript goals to Yandex Metrika."""

import argparse
import json
import os
import ssl
import sys
from tempfile import NamedTemporaryFile
from http.client import HTTPException, HTTPSConnection
from pathlib import Path

CONFIG = Path(__file__).resolve().parents[1] / '.local/metrika.env'
COUNTER = 115193251
AUTO_FORM_ID = 735236526
GOALS = {
    'check_start': 'Все проверки — запуск',
    'check_result': 'Все проверки — получение отчёта',
    'check_error': 'Все проверки — ошибка без результата',
    'check_retry': 'Все проверки — повторный запуск',
    'result_copy': 'Все проверки — копирование отчёта',
    'new_domain_check': 'Все проверки — смена домена',
    'article_tool_click': 'Блог — переход к инструменту',
    'tool_switch': 'Инструменты — переход к другой проверке',
    'destination_compare': 'Редиректы — сравнение адресов при переезде',
    'batch_start': 'Массовая проверка — запуск',
    'batch_result': 'Массовая проверка — получение отчёта',
    'batch_export': 'Массовая проверка — скачивание CSV',
    'batch_cancel': 'Массовая проверка — остановка',
    'broken_links_start': 'Битые ссылки — запуск поиска',
    'broken_links_result': 'Битые ссылки — получение результатов поиска',
    'links_check': 'Битые ссылки — проверка выбранных URL',
    'links_export': 'Битые ссылки — скачивание CSV',
    'audit_snapshot_save': 'Аудит сайта — сохранение снимка',
    'audit_snapshot_compare': 'Аудит сайта — сравнение снимков',
}
for prefix, title in {
    'availability': 'Доступность сайта', 'ssl': 'SSL-сертификат',
    'http_status': 'HTTP-код ответа', 'redirects': 'Редиректы',
    'dns': 'DNS-записи', 'sitemap': 'Sitemap', 'whois': 'WHOIS',
    'robots_txt': 'robots.txt', 'speed': 'Скорость сайта',
    'audit': 'Аудит сайта', 'email': 'Почта домена',
}.items():
    GOALS[prefix + '_start'] = title + ' — запуск'
    GOALS[prefix + '_result'] = title + ' — получение отчёта'

FAVORITES = {
    'check_start', 'check_result', 'check_error', 'check_retry',
    'new_domain_check', 'article_tool_click', 'audit_result',
}


def load_token():
    if CONFIG.is_file():
        for line in CONFIG.read_text(encoding='utf-8').splitlines():
            key, _, value = line.partition('=')
            token = value.strip()
            if key.strip() == 'METRIKA_TOKEN' and token and token.isascii() and token.isprintable() and ' ' not in token:
                return token
    raise ValueError(f'Заполните METRIKA_TOKEN в {CONFIG} без кавычек.')


def request(token, method='GET', goal_id=None, goal=None):
    context = ssl.create_default_context()
    if (sys.platform == 'darwin' and not context.get_ca_certs()
            and not os.getenv('SSL_CERT_FILE') and not os.getenv('SSL_CERT_DIR')):
        context.load_verify_locations(cafile='/etc/ssl/cert.pem')
    connection = HTTPSConnection('api-metrika.yandex.net', timeout=30, context=context)
    headers = {'Authorization': 'OAuth ' + token, 'Content-Type': 'application/json'}
    body = json.dumps({'goal': goal}).encode() if goal else None
    try:
        path = f'goal/{goal_id}' if goal_id else 'goals'
        connection.request(method, f'/management/v1/counter/{COUNTER}/{path}',
                           body=body, headers=headers)
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            hint = {
                401: 'Проверьте OAuth-токен.',
                403: 'Проверьте права приложения и доступ к счётчику.',
                429: 'Достигнут лимит запросов. Повторите позже.',
            }.get(response.status, 'Проверьте настройки целей и повторите просмотр.')
            raise ValueError(f'Метрика вернула HTTP {response.status}. {hint}')
        result = json.load(response)
        if method == 'DELETE':
            if result.get('success') is not True:
                raise ValueError('Метрика не подтвердила удаление автоцели.')
            return
        key = 'goal' if goal else 'goals'
        if not isinstance(result, dict) or not isinstance(result.get(key), dict if goal else list):
            raise ValueError('Неожиданный ответ API Метрики.')
        return result[key]
    finally:
        connection.close()


def plan(existing):
    changes = []
    ids = {}
    for event, name in GOALS.items():
        matches = [g for g in existing if g['type'] == 'action' and any(
            c.get('url') == event for c in g['conditions']
        )]
        current = matches[0] if matches else None
        if (len(matches) > 1 or any(g is not current and g['name'].strip().casefold() == name.casefold()
                                   for g in existing)):
            raise ValueError(f'Конфликт имени или идентификатора {event}.')
        goal = {'name': name, 'type': 'action', 'is_favorite': int(event in FAVORITES),
                'conditions': [{'type': 'exact', 'url': event}]}
        if current:
            if (current['goal_source'] != 'user' or current['status'] != 'Active'
                    or len(current['conditions']) != 1
                    or current['conditions'][0]['type'] not in ('exact', 'contain')):
                raise ValueError(f'Проверьте источник и условия цели {event}.')
            ids[event] = current['id']
            if all(current[k] == v for k, v in goal.items()):
                continue
            for key in ('default_price', 'is_retargeting', 'labels'):
                if key in current:
                    goal[key] = current[key]
        changes.append((ids.get(event), event, goal))
    return changes, ids


def auto_form(items):
    for item in items:
        if item['id'] == AUTO_FORM_ID:
            if (item['type'], item['goal_source'], item['name']) != ('form', 'auto', 'Автоцель: отправка формы'):
                raise ValueError('Настройки автоцели изменились. Удаление отменено.')
            return item


def backup(items):
    folder = CONFIG.parent / 'metrika'
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with NamedTemporaryFile('w', encoding='utf-8', dir=folder, prefix=f'{COUNTER}-',
                            suffix='.json', delete=False) as file:
        json.dump(items, file, ensure_ascii=False, indent=2)
        print('Копия настроек', file.name)


def verify(items, ids):
    changes, actual = plan(items)
    if changes or ids != actual:
        raise ValueError('Цели или их ID не совпали с планом. Повторите предпросмотр.')


def sync(token, apply, delete_form=False):
    items = request(token)
    changes, ids = plan(items)
    remove = auto_form(items) if delete_form else None
    for goal_id, event, goal in changes:
        action = f'Изменить {goal_id}' if goal_id else 'Добавить'
        print(action, event, goal['name'], '★' if goal['is_favorite'] else '')
    if remove:
        print('Удалить', AUTO_FORM_ID, remove['name'])
    print(f'Счётчик {COUNTER} · добавить {len(GOALS)-len(ids)}, изменить {len(changes)+len(ids)-len(GOALS)}, удалить {int(bool(remove))}')
    if not apply or not (changes or remove):
        return
    backup(items)
    for goal_id, event, goal in changes:
        print('Синхронизация', event, flush=True)
        result = request(token, 'PUT' if goal_id else 'POST', goal_id, goal)
        if goal_id and result['id'] != goal_id:
            raise ValueError(f'Неожиданный ID цели {event}.')
        ids[event] = result['id']
    items = request(token)
    verify(items, ids)
    if remove and auto_form(items):
        request(token, 'DELETE', AUTO_FORM_ID)
        items = request(token)
        verify(items, ids)
        if auto_form(items):
            raise ValueError('Автоцель всё ещё активна.')
    print(f'Проверено целей — {len(ids)}. В избранном — {len(FAVORITES)}.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Синхронизация целей Яндекс Метрики для mayaknu.ru.')
    parser.add_argument('--apply', action='store_true', help='создать и обновить цели')
    parser.add_argument('--delete-auto-form', action='store_true',
                        help=f'удалить только автоцель отправки формы {AUTO_FORM_ID} при --apply')
    args = parser.parse_args()
    try:
        sync(load_token(), args.apply, args.delete_auto_form)
    except ValueError as error:
        sys.exit(str(error))
    except (OSError, HTTPException, KeyError, TypeError, AttributeError):
        sys.exit('Не удалось прочитать настройки или ответ Метрики. Повторите предпросмотр.')
