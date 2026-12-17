"""Reject Japanese text outside game translation catalogs (Python 3)."""

import argparse
import json
import os
from pathlib import Path
import re
import sys


EXCLUDED_DIRS = {
    '.git', 'node_modules', 'dist', 'build-capacitor', 'release-apk',
    'release-exe', 'backups', 'artifacts', '.route-jobs', '.tmp-java',
    '.gradle', 'build', '__pycache__', '.venv', 'venv',
}
EXTENSIONS = {
    '.js', '.mjs', '.cjs', '.html', '.css', '.cs', '.py', '.ts', '.tsx',
    '.jsx', '.ps1', '.sh', '.java', '.kt', '.xml', '.gradle', '.json',
}
JAPANESE = re.compile(
    r'[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff'
    r'\uff66-\uff9f\u3001\u3002\u3005-\u3007'
    r'\U00020000-\U000323af]'
)
ANDROID_PUBLIC = ('android', 'app', 'src', 'main', 'assets', 'public')


def audit(root):
    checked = 0
    findings = []
    errors = []

    def walk_error(error):
        errors.append(str(error))

    for directory, dirs, names in os.walk(root, onerror=walk_error, followlinks=False):
        dirs[:] = sorted(name for name in dirs if name not in EXCLUDED_DIRS
                         and not name.startswith('.tmp-puppeteer-check')
                         and not (Path(directory) / name).is_symlink())
        for name in sorted(names):
            file = Path(directory) / name
            relative = file.relative_to(root)
            if relative.parts[:len(ANDROID_PUBLIC)] == ANDROID_PUBLIC:
                continue
            if file.suffix.lower() not in EXTENSIONS or name == 'package-lock.json':
                continue
            # Imported GIS metadata is an external asset, not authored source.
            if relative.parts[0] == 'resource' and file.suffix.lower() == '.json':
                continue
            if file.is_symlink():
                continue
            checked += 1
            try:
                source = file.read_text(encoding='utf-8-sig')
                is_locale = relative.parent.parts == ('src', 'locales') and file.suffix.lower() == '.json'
                if not is_locale:
                    for number, line in enumerate(source.splitlines(), 1):
                        match = JAPANESE.search(line)
                        if match:
                            findings.append(f'{relative.as_posix()}:{number}:{match.start() + 1}: Japanese text')
                if file.suffix.lower() == '.json':
                    decoded = json.dumps(json.loads(source), ensure_ascii=False)
                    if not is_locale and JAPANESE.search(decoded) and not JAPANESE.search(source):
                        findings.append(f'{relative.as_posix()}: escaped Japanese text in JSON')
            except (OSError, UnicodeError, ValueError) as error:
                errors.append(f'{relative.as_posix()}: {error}')
    return checked, findings, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parent.parent,
                        help='Source root (defaults to the repository, regardless of working directory)')
    root = parser.parse_args().root.resolve()
    if not root.is_dir():
        print(f'ERROR: Source root is not a directory: {root}', file=sys.stderr)
        return 2
    checked, findings, errors = audit(root)
    for message in findings + errors:
        print(message, file=sys.stderr)
    if findings or errors:
        print(f'FAIL English source audit: {len(findings)} findings, {len(errors)} read/parse errors '
              f'in {checked} files.', file=sys.stderr)
        return 1
    print(f'PASS English source audit: {checked} code and authored data files; Japanese text allowed in translation catalogs.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
