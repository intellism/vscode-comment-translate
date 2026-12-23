"""Check the approved 3.1.1 contents without installing or extracting the VSIX."""
import hashlib
import json
import pathlib
import runpy
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile

checks = runpy.run_path(str(pathlib.Path(__file__).with_name('promotion') / 'archive.py'))
require = checks['require']
ICON = 'extension/icon.png'
ICON_SHA = '8d92fffbb7b3a6ae45ffbedd956d576fa187d634a1d9c65accc457da3cd1d479'
# Original 51284373633/1, artifact 17643585143. Hash uncompressed bytes by path,
# excluding exactly the main icon. The original archive need not remain online.
OTHER_FILES = '3dd7b7e94c06f0922d43a366f143c7bd2c11a1f6eda8870b147f3d3014311d48'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inspect(archive, icon_sha, others):
    names = checks['inventory'](archive)
    require(len(names) == 295 and ICON in names, 'unexpected package inventory')
    for item in archive.infolist():
        require(item.compress_type == zipfile.ZIP_DEFLATED and not item.flag_bits & 1,
                'unexpected compression or encryption')
    png = archive.read(ICON)
    require(digest(png) == icon_sha and png[:16] == b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR'
            and struct.unpack_from('>II', png, 16) == (1024, 960), 'unexpected icon')
    files = {name: digest(archive.read(name)) for name in names if name != ICON}
    canonical = json.dumps(files, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')
    require(digest(canonical) == others, 'non-icon contents changed')

    pkg = json.loads(archive.read('extension/package.json'))
    require((pkg['publisher'], pkg['name'], pkg['version'], pkg['main'], pkg['icon']) ==
            ('intellsmi', 'comment-translate', '3.1.1', './dist/extension', 'icon.png'), 'package identity')
    raw = archive.read('extension.vsixmanifest')
    checks['stable_manifest'](raw, '3.1.1')
    xml = ET.fromstring(raw)
    ns = {'v': 'http://schemas.microsoft.com/developer/vsx-schema/2011'}
    icons = xml.findall('v:Metadata/v:Icon', ns)
    assets = xml.findall('v:Assets/v:Asset[@Type="Microsoft.VisualStudio.Services.Icons.Default"]', ns)
    require([i.text for i in icons] == [ICON] and [a.get('Path') for a in assets] == [ICON],
            'manifest icon mismatch')
    return dict(iconSha256=icon_sha, otherFilesSha256=others, entrySha256=files['extension/dist/extension.js'],
                changelog=archive.read('extension/changelog.md').decode('utf-8'))


if __name__ == '__main__':
    file = pathlib.Path(sys.argv[1])
    require(file.stat().st_size <= 16 * 1024 * 1024, 'oversized VSIX')
    with zipfile.ZipFile(file) as package:
        print(json.dumps(inspect(package, ICON_SHA, OTHER_FILES)))
