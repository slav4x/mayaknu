#!/usr/bin/env python3
"""Read-only report for completed calendar days, using the existing Metrika token."""

import argparse
import sys
from datetime import date, timedelta
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlencode

from metrika_api import CONFIG, COUNTER, api, load_token

EVENTS = ['article_tool_click', 'check_start', 'check_result', 'check_error', 'check_retry']
COLUMNS = 'Визиты | Посетители | Из статьи | Запуск | Отчёт | Ошибка | Повтор'


def query(token, start, end, metrics, **options):
    params = dict(ids=COUNTER, date1=start, date2=end, metrics=','.join(metrics),
                  accuracy='full', lang='ru', limit=30, **options)
    return api(token, '/stat/v1/data?' + urlencode(params))


def cell(text):
    return str(text).replace('|', ' ').replace('\n', ' ').replace('<', '&lt;').replace('>', '&gt;')


def table(title, data):
    rows = [f'## {title}', '', f'| Группа | {COLUMNS} |', '|' + '---|' * 8]
    for label, metrics in [('Всего', data['totals'])] + [
        (r['dimensions'][0]['name'] or 'Без значения', r['metrics']) for r in data['data']
    ]:
        rows.append('| ' + cell(label) + ' | ' + ' | '.join(f'{v:.0f}' for v in metrics) + ' |')
    if data.get('sampled'):
        rows.append('\nМетрика использовала выборку.')
    return rows + ['']


def report(token, start, end):
    items = api(token, f'/management/v1/counter/{COUNTER}/goals')['goals']
    goals = {}
    for g in items:
        if g['type'] != 'action' or g['status'] != 'Active' or len(g['conditions']) != 1:
            continue
        condition = g['conditions'][0]
        if condition['type'] == 'exact':
            event = condition['url']
            if event in goals:
                raise ValueError(f'Дублируется событие {event}')
            goals[event] = g
    if not set(EVENTS).issubset(goals):
        raise ValueError('Не найдены общие цели. Сверьте настройки через metrika-goals.py.')
    metrics = {e: f"ym:s:goal{g['id']}visits" for e, g in goals.items()}
    overview = ['ym:s:visits', 'ym:s:users'] + [metrics[e] for e in EVENTS]
    sources = query(token, start, end, overview, dimensions='ym:s:lastTrafficSource', sort='-ym:s:visits')
    landings = query(token, start, end, overview, dimensions='ym:s:startURLPath',
                     filters="ym:s:lastTrafficSource=='organic'", sort='-ym:s:visits')
    rows = [f'# Маякну · {start} — {end}', '', f'Счётчик {COUNTER}. По целям показаны визиты хотя бы с одним достижением. '
            'Один визит может включать несколько целей. Учитываются частичные отчёты и контрольные визиты.', '']
    rows += table('Источники по последнему переходу', sources)
    rows += table('Поиск · до 30 страниц входа без параметров', landings)
    rows += ['## Визиты по событиям', '', '| Цель | Событие | Визиты |', '|---|---|---:|']
    events = sorted(goals)
    for i in range(0, len(events), 10):
        group = events[i:i + 10]
        values = query(token, start, end, [metrics[e] for e in group])['totals']
        if len(values) != len(group):
            raise ValueError('Неполный ответ по целям')
        for event, total in zip(group, values):
            rows.append(f"| {cell(goals[event]['name'])} | `{cell(event)}` | {total:.0f} |")
    return '\n'.join(rows) + '\n'


def save(start, end):
    content = report(load_token(), start, end)
    folder = CONFIG.parent / 'metrika'
    folder.mkdir(exist_ok=True, mode=0o700)
    path = folder / f'report-{start}-{end}.md'
    with NamedTemporaryFile('w', dir=folder, encoding='utf-8', delete=False) as output:
        output.write(content)
    Path(output.name).replace(path)
    print(path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Отчёт за завершённые дни, включая дату --end')
    parser.add_argument('--days', type=int, default=7)
    parser.add_argument('--end', type=date.fromisoformat, default=date.today()-timedelta(days=1))
    args = parser.parse_args()
    if not 1 <= args.days <= 90 or args.end >= date.today():
        parser.error('Укажите от 1 до 90 дней и дату до сегодняшней.')
    try:
        save(args.end - timedelta(days=args.days - 1), args.end)
    except (OSError, HTTPException, ValueError, KeyError, TypeError) as error:
        sys.exit(f'Отчёт не сформирован. {error}')
