import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import metrika_report as report


class ReportTest(unittest.TestCase):
    def test_metrics_and_landings(self):
        events = report.EVENTS + [f'tool_{i}' for i in range(36)]
        goals = [{'type': 'action', 'status': 'Active', 'name': event, 'id': i,
                  'conditions': [{'type': 'exact', 'url': event}]} for i, event in enumerate(events)]
        calls = []

        def api(token, path):
            if path.endswith('/goals'):
                return {'goals': goals}
            params = parse_qs(urlsplit(path).query)
            calls.append(params)
            count = len(params['metrics'][0].split(','))
            self.assertLessEqual(count, 10)
            return {'totals': [2]*count, 'data': []}

        with patch.object(report, 'api', api):
            text = report.report('private-token', '2026-12-01', '2026-12-07')
        self.assertEqual(len(calls), 7)
        self.assertIn('organic', calls[1]['filters'][0])
        self.assertEqual(calls[1]['dimensions'], ['ym:s:startURLPath'])
        self.assertIn('`tool_35` | 2', text)
        self.assertNotIn('private-token', text)

    def test_missing_events(self):
        with patch.object(report, 'api', return_value={'goals': []}), self.assertRaises(ValueError):
            report.report('dummy', '2026-12-01', '2026-12-07')
