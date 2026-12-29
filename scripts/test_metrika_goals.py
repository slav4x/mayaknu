import io
import unittest
from contextlib import redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from unittest.mock import patch

spec = spec_from_file_location('goals', Path(__file__).with_name('metrika-goals.py'))
goals = module_from_spec(spec)
spec.loader.exec_module(goals)


class GoalsTest(unittest.TestCase):
    def setUp(self):
        self.items = []
        self.output = io.StringIO()
        context = redirect_stdout(self.output)
        context.__enter__()
        self.addCleanup(context.__exit__, None, None, None)

        backup = patch.object(goals, 'backup')
        self.backup = backup.start()
        self.addCleanup(backup.stop)
        api = patch.object(goals, 'request', self.api)
        self.api_mock = api.start()
        self.addCleanup(api.stop)

    def api(self, token, method='GET', goal_id=None, goal=None):
        if method == 'GET':
            return self.items.copy()
        if method == 'POST':
            item = dict(goal, id=len(self.items)+1, goal_source='user', status='Active')
            self.items.append(item)
            return item
        item = next(i for i in self.items if i['id'] == goal_id)
        if method == 'DELETE':
            self.items.remove(item)
            return
        self.assertEqual(method, 'PUT')
        item.update(goal)
        return item

    def test_preview_and_repeat(self):
        goals.sync('dummy', False)
        self.assertEqual(self.items, [])
        self.backup.assert_not_called()
        goals.sync('dummy', True)
        self.assertEqual(len(self.items), 53)
        self.assertEqual(sum(g['is_favorite'] for g in self.items), 7)
        goals.sync('dummy', True)
        self.backup.assert_called_once()

    def test_updates_keep_id_and_price(self):
        goals.sync('dummy', True)
        item = self.items[0]
        item.update(name='Старое имя', is_favorite=0, default_price=50)
        item['conditions'][0]['type'] = 'contain'
        goals.sync('dummy', True)
        self.assertEqual(item['id'], 1)
        self.assertEqual(item['name'], goals.GOALS['check_start'])
        self.assertEqual(item['conditions'], [{'type': 'exact', 'url': 'check_start'}])
        self.assertEqual(item['is_favorite'], 1)
        self.assertEqual(item['default_price'], 50)

    def test_name_conflict_blocks_writes(self):
        self.items.append({'type': 'url', 'name': goals.GOALS['email_start']})
        with self.assertRaises(ValueError):
            goals.sync('dummy', True)
        self.backup.assert_not_called()

    def test_retry_after_interruption(self):
        def interrupted(*args):
            result = self.api(*args)
            if len(self.items) == 4:
                raise TimeoutError
            return result
        with patch.object(goals, 'request', interrupted), self.assertRaises(TimeoutError):
            goals.sync('dummy', True)
        goals.sync('dummy', True)
        self.assertEqual(len(self.items), 53)
        self.assertEqual({g['conditions'][0]['url'] for g in self.items}, set(goals.GOALS))

    def test_delete_is_opt_in_and_scoped(self):
        form = dict(id=goals.AUTO_FORM_ID, type='form', goal_source='auto', name='Автоцель: отправка формы')
        other = dict(form, id=900)
        self.items.extend([form, other])
        goals.sync('dummy', True)
        goals.sync('dummy', False, True)
        self.assertIn(form, self.items)
        with patch.object(goals, 'verify', side_effect=ValueError), self.assertRaises(ValueError):
            goals.sync('dummy', True, True)
        self.assertIn(form, self.items)
        goals.sync('dummy', True, True)
        self.assertNotIn(form, self.items)
        self.assertIn(other, self.items)
        goals.sync('dummy', True, True)
        self.assertEqual(len(self.items), 54)
