"""Read only approved regular files. Never use archive paths as extraction targets."""
import hashlib
import io
import json
import pathlib
import stat
import sys
import xml.etree.ElementTree as ET
import zipfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def inventory(archive):
    names = set()
    size = 0
    for entry in archive.infolist():
        name = entry.orig_filename
        require(name == entry.filename and '\\' not in name and ':' not in name
                and not any(x in ('', '.', '..') for x in name.split('/')), 'unsafe path')
        require(name.casefold() not in names, 'duplicate path')
        names.add(name.casefold())
        require(stat.S_ISREG(entry.external_attr >> 16), 'non-regular file')
        size += entry.file_size
        require(size < 64 * 1024 * 1024 and len(names) <= 512, 'size limit')
    return set(archive.namelist())


def unpack(root, pin, expected):
    with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as outer:
        names = inventory(outer)
        require(set(expected) <= names, 'missing evidence or package')
        require(names == set(expected), 'unexpected file')
        for name in expected:
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as stream:
                stream.write(outer.read(name))

    vsix = (root / ('comment-translate-' + pin['version'] + '.vsix')).read_bytes()
    if 'sha256' in pin:
        require(hashlib.sha256(vsix).hexdigest() == pin['sha256'], 'VSIX digest')
    with zipfile.ZipFile(io.BytesIO(vsix)) as package:
        inventory(package)
        manifest = ET.fromstring(package.read('extension.vsixmanifest'))
        identities = manifest.findall('{*}Metadata/{*}Identity')
        require(len(identities) == 1, 'VSIX identity')
        identity = identities[0]
        require(identity.get('Publisher') == 'intellsmi' and identity.get('Id') == 'comment-translate'
                and identity.get('Version') == pin['version'] and not identity.get('TargetPlatform'),
                'VSIX metadata')
        for name in ['package.json', 'changelog.md', 'dist/extension.js']:
            with (root / ('packaged-' + pathlib.Path(name).name)).open('xb') as stream:
                stream.write(package.read('extension/' + name))


if __name__ == '__main__':
    unpack(pathlib.Path(sys.argv[1]), json.loads(sys.argv[2]), json.loads(sys.argv[3]))
