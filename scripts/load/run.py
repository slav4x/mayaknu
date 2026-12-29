#!/usr/bin/env python3
"""Exercise real HTTP probes inside an offline, disposable Docker network."""

from concurrent.futures import ThreadPoolExecutor, wait
import argparse
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time
import uuid

HERE = Path(__file__).resolve().parent


def output(*args):
    return subprocess.check_output(args, text=True, timeout=30).strip()


def snapshot(project):
    raw = output('docker', 'exec', f'{project}-api-1', 'cat', '/proc/1/status', '/proc/net/tcp')
    rss = int(re.search(r'VmRSS:\s+(\d+)', raw).group(1))
    connected = sum(bool(re.search(r'\s[\dA-F]{8}:0050 (01|02|03|08) ', line)) for line in raw.splitlines())
    counters = output('docker', 'exec', f'{project}-fixture-1', 'wget', '-qO-', 'http://127.0.0.1:9090')
    return {'rss_kib': rss, 'tcp': connected, **json.loads(counters)}


def wave(project, mode, count, rounds):
    network = project + '_default'
    if output('docker', 'network', 'inspect', '-f', '{{.Internal}}', network) != 'true':
        raise RuntimeError('Expected an isolated Docker network')
    starts = int(time.time() * 1000) + 6000

    def worker(index):
        cmd = ['docker', 'run', '--rm', '--pull', 'never', '--network', network, '--read-only',
               '--cap-drop', 'ALL', '--name', f'{project}-client-{index}',
               '-v', f'{HERE}/client.cjs:/client.cjs:ro', 'node:24-alpine',
               'node', '/client.cjs', mode, str(index), str(starts), str(rounds)]
        return json.loads(subprocess.check_output(cmd, text=True, timeout=rounds * 7 + 40))

    with ThreadPoolExecutor(max_workers=count) as pool:
        jobs = [pool.submit(worker, index) for index in range(count)]
        try:
            while wait(jobs, timeout=30).not_done:
                print('sample', snapshot(project), flush=True)
            return [job.result() for job in jobs]
        except BaseException:
            names = [f'{project}-client-{i}' for i in range(count)]
            subprocess.run(['docker', 'stop', '-t', '1', *names], timeout=30, check=False)
            raise


def steady(project, rounds):
    before = snapshot(project)
    print('before', before, flush=True)
    stats = wave(project, 'steady', 10, rounds)
    after = snapshot(project)
    print('after', after, flush=True)
    latencies = sorted(t for group in stats for t in group)
    assert len(latencies) == 10 * rounds
    assert after['total'] - before['total'] == 2 * len(latencies)
    assert after['active'] == after['tcp'] == 0
    assert after['peak'] == 10, after
    print(json.dumps({'checks': len(latencies), 'p95_ms': latencies[math.ceil(.95 * len(latencies)) - 1],
                      'min_ms': min(latencies), 'max_ms': max(latencies)}), flush=True)


def journal(project, directory, expected):
    # The only writer is idle by this point.
    path = directory / 'snapshot.sqlite'
    with path.open('wb') as f:
        subprocess.run(['docker', 'exec', f'{project}-api-1', 'cat', '/tmp/load.sqlite'],
                       stdout=f, check=True, timeout=30)
    db = sqlite3.connect(path)
    try:
        counts = dict(db.execute('SELECT status, COUNT(*) FROM checks GROUP BY status'))
        print('journal', counts)
        assert counts == expected, counts
    finally:
        db.close()


def limits(project, directory, checks):
    before = snapshot(project)
    result = subprocess.check_output(
        ['docker', 'exec', '-i', f'{project}-fixture-1', 'node', '-', 'quotas'],
        input=(HERE / 'client.cjs').read_text(), text=True, timeout=30).strip()
    print('Retry-After', result, flush=True)
    total = before['total'] + 18
    assert snapshot(project)['total'] == total
    for _ in range(2):
        responses = wave(project, 'capacity', 10, 1)
        success = sum(group.count(200) for group in responses)
        rejected = sum(group.count(503) for group in responses)
        current = snapshot(project)
        print('burst', {'200': success, '503': rejected, **current}, flush=True)
        assert (success, rejected) == (24, 6)
        total += success
        assert current['peak'] == 24 and current['total'] == total
        assert current['active'] == current['tcp'] == 0
    journal(project, directory, {'success': checks + 18 + 48, 'error': 1})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--quick', action='store_true', help='Run three rounds instead of 94')
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run without -O to enable assertions')
    project = 'mayaknu-load-' + uuid.uuid4().hex[:10]
    root = HERE.parents[1]
    arch = {'aarch64': 'arm64', 'arm64': 'arm64', 'x86_64': 'amd64', 'amd64': 'amd64'}[
        output('docker', 'info', '-f', '{{.Architecture}}')]
    (root / '.local').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root / '.local') as work:
        directory = Path(work)
        executable = directory / 'probe'
        env = dict(os.environ, GOPROXY='off', GOTOOLCHAIN='local', GOOS='linux', GOARCH=arch,
                   CGO_ENABLED='0', LOAD_API=str(executable))
        go = root / '.local/go/bin/go'
        subprocess.run([go if go.is_file() else 'go', 'build', '-trimpath', '-o', executable, '.'],
                       cwd=root / 'api', env=env, check=True)
        compose = ['docker', 'compose', '--env-file', '/dev/null', '-p', project, '-f', HERE / 'compose.yaml']
        rounds = 3 if args.quick else 94
        try:
            subprocess.run([*compose, 'up', '--wait', '--pull', 'never', '--no-build'],
                           check=True, env=env, timeout=60)
            rules = output('docker', 'exec', f'{project}-guard-1', 'iptables', '-S', 'OUTPUT')
            assert '-P OUTPUT DROP' in rules and '-d 11.207.96.99/32 -j REJECT' in rules
            steady(project, rounds)
            journal(project, directory, {'success': rounds * 10})
            limits(project, directory, rounds * 10)
        finally:
            subprocess.run([*compose, 'down', '-t', '2', '-v'], env=env, check=True, timeout=60)


if __name__ == '__main__':
    main()
