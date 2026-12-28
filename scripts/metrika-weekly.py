#!/usr/bin/env python3
"""Install or remove the current user's weekly report on macOS."""
import argparse
import os
import plistlib
import subprocess
import sys
from pathlib import Path

label = 'ru.mayaknu.metrika-report'
domain = f'gui/{os.getuid()}'
plist = Path.home() / 'Library/LaunchAgents' / (label + '.plist')
script = Path(__file__).resolve().with_name('metrika_report.py')
folder = script.parents[1] / '.local/metrika'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['install', 'remove'])
    action = parser.parse_args().action
    if sys.platform != 'darwin':
        parser.error('Для расписания на macOS нужен launchd.')
    if action == 'remove':
        subprocess.run(['launchctl', 'bootout', domain, str(plist)], check=True)
        plist.unlink()
        return
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    plist.parent.mkdir(parents=True, exist_ok=True)
    config = {
        'Label': label,
        'ProgramArguments': [sys.executable, '-B', str(script)],
        'StartCalendarInterval': {'Weekday': 1, 'Hour': 10, 'Minute': 0},
        'StandardOutPath': str(folder / 'weekly.log'),
        'StandardErrorPath': str(folder / 'weekly.err'),
    }
    with plist.open('xb') as file:
        plistlib.dump(config, file)
    subprocess.run(['launchctl', 'bootstrap', domain, str(plist)], check=True)


if __name__ == '__main__':
    main()
