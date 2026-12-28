"""Create the public npm tarball and the offline Codex marketplace ZIP."""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile


root = Path(__file__).resolve().parents[1]
out = root / 'dist'
out.mkdir(exist_ok=True)
manifest = Path('.agents/plugins/marketplace.json')
plugin = Path('plugins/astra-auto-compact')
source = root / plugin
package = json.loads((source / 'package.json').read_text())
release = f"{package['name']}-{package['version']}"

# Only stage files intended for distribution. No install scripts are needed.
with tempfile.TemporaryDirectory() as tmp:
    stage = Path(tmp)
    for file in ('README.md', 'LICENSE'):
        shutil.copy2(root / file, stage / file)
    shutil.copy2(root / manifest, stage / 'marketplace.json')
    for file in ('plugin.json', 'package.json'):
        shutil.copy2(source / file, stage / file)
    for directory in ('bin', 'hooks', 'node_modules/ws'):
        shutil.copytree(source / directory, stage / directory)
    subprocess.run(['npm', 'pack', '--ignore-scripts', '--pack-destination', str(out)],
                   cwd=stage, check=True)

    with ZipFile(out / f'{release}.zip', 'w', ZIP_DEFLATED) as archive:
        archive.write(root / manifest, Path(release) / manifest)
        for file in sorted(stage.rglob('*')):
            if not file.is_file() or file == stage / 'marketplace.json':
                continue
            rel = file.relative_to(stage)
            if rel == Path('README.md') or rel == Path('LICENSE'):
                archive.write(file, Path(release) / rel)
            if rel != Path('README.md'):
                archive.write(file, Path(release) / plugin / rel)
        archive.write(source / 'package-lock.json', Path(release) / plugin / 'package-lock.json')
    print(out / f'{release}.zip')
