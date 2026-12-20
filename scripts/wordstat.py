#!/usr/bin/env python3
"""Collect Yandex Wordstat results for a list of search phrases."""

import argparse
import csv
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / '.local/wordstat.env'
ENDPOINT = 'https://searchapi.api.cloud.yandex.net/v2/wordstat/topRequests'


def load_config():
    settings = {}
    for line in CONFIG.read_text(encoding='utf-8').splitlines():
        name, _, value = line.partition('=')
        settings[name.strip()] = value.strip()
    for name in ('YANDEX_FOLDER_ID', 'YANDEX_API_KEY'):
        if not settings.get(name):
            raise ValueError(f'Заполните {name} в {CONFIG}')
    return settings


def collect(body, api_key):
    request = Request(
        ENDPOINT,
        data=json.dumps(body).encode('utf-8'),
        headers={'Authorization': f'Api-Key {api_key}', 'Content-Type': 'application/json'},
    )
    with urlopen(request, timeout=30) as response:
        result = json.load(response)
    # A protobuf JSON response can omit all fields when there are zero matches.
    if not isinstance(result, dict) or (result and not {'totalCount', 'results', 'associations'}.intersection(result)):
        raise ValueError('Неожиданный формат ответа Wordstat')
    return result


def save_result(path, record):
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            json.dump(record, handle, ensure_ascii=False)
        except Exception:
            temporary.unlink(missing_ok=True)
            raise
    try:
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phrases', nargs='?', type=Path, default=ROOT / 'docs/wordstat-seeds.tsv')
    parser.add_argument('--region', default='225', help='код региона, по умолчанию Россия (225)')
    parser.add_argument('--max-requests', default=80, type=int, help='лимит новых вызовов за запуск')
    parser.add_argument('--exact', action='store_true', help='замер фраз без дополнительных слов')
    parser.add_argument('--dry-run', action='store_true', help='показать объём без обращения к API')
    args = parser.parse_args()
    if args.max_requests < 1:
        parser.error('--max-requests должен быть положительным')
    if not args.region.isascii() or not args.region.isdecimal():
        parser.error('--region должен быть числовым кодом')

    with args.phrases.open(encoding='utf-8-sig', newline='') as handle:
        reader = csv.DictReader(handle, delimiter='\t')
        if not {'topic', 'phrase'}.issubset(reader.fieldnames or []):
            parser.error('ожидается TSV со столбцами topic и phrase')
        phrases = list(dict.fromkeys(
            (row['topic'].strip(), row['phrase'].strip())
            for row in reader if row['topic'] and row['phrase'] and row['phrase'].strip()
        ))
    if not phrases:
        parser.error('в TSV нет фраз')
    if args.exact and any('"' in phrase for _, phrase in phrases):
        parser.error('передавайте фразы для --exact без кавычек')
    if args.dry_run:
        count = min(len({phrase for _, phrase in phrases}), args.max_requests)
        print(f'{len(phrases)} строк, до {count} новых вызовов GetTop, до {count * 0.02:.2f} ₽ без учёта кэша')
        return 0

    settings = load_config()
    directory = ROOT / '.local/wordstat'
    cache = directory / 'responses'
    cache.mkdir(parents=True, exist_ok=True)
    mode = 'exact' if args.exact else 'discovery'
    output = directory / f'{args.phrases.stem}-{args.region}-{mode}.tsv'
    calls = processed = 0
    error = None
    with output.open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle, delimiter='\t', lineterminator='\n')
        writer.writerow(['topic', 'seed', 'kind', 'phrase', 'count_30d', 'collected_at_utc'])
        for topic, phrase in phrases:
            parameters = {
                'phrase': f'"{phrase}"' if args.exact else phrase,
                'regions': [args.region],
                'devices': ['DEVICE_ALL'],
                'numPhrases': 1 if args.exact else 100,
            }
            cache_id = hashlib.sha256(json.dumps(parameters, sort_keys=True).encode()).hexdigest()
            path = cache / f'{cache_id}.json'
            if path.exists():
                record = json.loads(path.read_text(encoding='utf-8'))
            elif calls >= args.max_requests:
                continue
            else:
                calls += 1
                try:
                    result = collect({**parameters, 'folderId': settings['YANDEX_FOLDER_ID']}, settings['YANDEX_API_KEY'])
                except HTTPError as exc:
                    error = f'Wordstat вернул HTTP {exc.code} для фразы «{phrase}».'
                    break
                except (URLError, TimeoutError, ValueError):
                    error = f'Не удалось получить ответ Wordstat для фразы «{phrase}».'
                    break
                record = {'collected_at_utc': datetime.now(timezone.utc).isoformat(), 'response': result}
                save_result(path, record)

            result = record['response']
            collected_at = record['collected_at_utc']
            writer.writerow([topic, phrase, 'quoted_total' if args.exact else 'seed_total',
                             phrase, result.get('totalCount', '0'), collected_at])
            if not args.exact:
                for field in ('results', 'associations'):
                    for item in result.get(field, []):
                        writer.writerow([topic, phrase, field, item['phrase'], item.get('count', '0'), collected_at])
            processed += 1

    print(f'Обработано {processed}/{len(phrases)} строк, новых попыток {calls}. TSV: {output}')
    if error:
        print(error, file=sys.stderr)
    return int(error is not None)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except FileNotFoundError as exc:
        sys.exit(f'Файл не найден: {exc.filename}')
    except ValueError as exc:
        sys.exit(str(exc))
