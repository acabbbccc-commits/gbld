"""Regression tests for source-language checks; no third-party dependencies."""

from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from check_english_sources import audit


class EnglishSourceTests(unittest.TestCase):
    def setUp(self):
        workspace = Path(__file__).resolve().parent.parent
        scratch = workspace / 'artifacts' / 'english-audit-tests'
        scratch.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def put(self, name, content):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(content, encoding='utf-8')

    def test_english_passes_and_only_source_is_scanned(self):
        self.put('src/main.js', '// English\nconst name = "Supply Priority";')
        for file in ['node_modules/vendor.js', 'dist/bundle.js', 'backups/old.js',
                     'artifacts/report.json', 'resource/map.json',
                     'android/app/src/main/assets/public/bundle.js']:
            self.put(file, '\u65e5\u672c\u8a9e')
        self.assertEqual(audit(self.root), (1, [], []))

    def test_comments_strings_html_and_halfwidth_are_rejected(self):
        self.put('src/main.js', '// English\n// \u65e5\u672c\u8a9e\nconst name = "\u30d1\u30fc\u30c4";')
        self.put('index.html', '<p>\u3042\uff76</p>')
        checked, findings, errors = audit(self.root)
        self.assertEqual(checked, 2)
        self.assertEqual(len(findings), 3)
        self.assertIn('src/main.js:2:4: Japanese text', findings)
        self.assertEqual(errors, [])

    def test_escaped_json_is_rejected(self):
        self.put('src/catalog.json', '{"name":"\\u65e5\\u672c"}')
        self.assertIn('escaped Japanese text in JSON', audit(self.root)[1][0])

    def test_translation_catalogs_allow_japanese_but_must_be_valid_json(self):
        self.put('src/locales/ui.json', '{"hello":{"ja":"\u3053\u3093\u306b\u3061\u306f","en":"Hello"}}')
        self.put('src/locales/broken.json', '{')
        self.put('src/locales/app.js', 'const word = "\u65e5\u672c\u8a9e";')
        checked, findings, errors = audit(self.root)
        self.assertEqual(checked, 3)
        self.assertEqual(len(findings), 1)
        self.assertIn('src/locales/app.js', findings[0])
        self.assertEqual(len(errors), 1)
        self.assertIn('src/locales/broken.json', errors[0])

    def test_invalid_encoding_and_json_fail_closed(self):
        (self.root / 'bad.py').write_bytes(b'\xff')
        self.put('bad.json', '{')
        self.assertEqual(len(audit(self.root)[2]), 2)

    def test_cli_failure_status_from_another_working_directory(self):
        self.put('main.js', '// \u65e5\u672c\u8a9e')
        command = [sys.executable, str(Path(__file__).with_name('check_english_sources.py').resolve()),
                   '--root', str(self.root)]
        result = subprocess.run(command, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn('main.js:1:4', result.stderr)


if __name__ == '__main__':
    unittest.main()
