"""Read only approved regular files. Never use archive paths as extraction targets."""
import hashlib
import io
import json
import pathlib
import re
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


def stable_manifest(raw, version):
    xml = raw.decode('utf-8')
    require('<!DOCTYPE' not in xml, 'VSIX doctype')
    root = ET.fromstring(xml)
    ns = '{http://schemas.microsoft.com/developer/vsx-schema/2011}'
    require(root.tag == ns + 'PackageManifest' and
            not any(e.tag.split('}')[-1].casefold() == 'packagemanifest' for e in root.iter() if e is not root),
            'VSIX root')

    def children(parent, name, multiple=False):
        # Count every occurrence, including misplaced and foreign-namespace aliases.
        direct = parent.findall(ns + name)
        occurrences = [e for e in root.iter() if e.tag.split('}')[-1].casefold() == name.casefold()]
        require(direct and direct == occurrences and (multiple or len(direct) == 1), 'VSIX ' + name)
        for element in direct:
            require(not (element.text or '').strip() and all(not (e.tail or '').strip() for e in element),
                    'VSIX element content')
        return direct

    metadata, = children(root, 'Metadata')
    identity, = children(metadata, 'Identity')
    require(not metadata.attrib and len(identity) == 0
            and set(identity.attrib) <= {'Id', 'Publisher', 'Version', 'Language'}
            and identity.get('Publisher') == 'intellsmi' and identity.get('Id') == 'comment-translate'
            and identity.get('Version') == version, 'VSIX metadata')
    group, = children(metadata, 'Properties')
    properties = children(group, 'Property', multiple=True)
    require(not group.attrib and list(group) == properties, 'VSIX properties')
    ids = set()
    for prop in properties:
        key = prop.get('Id', '')
        require(len(prop) == 0 and set(prop.attrib) == {'Id', 'Value'}
                and re.fullmatch(r'[A-Za-z0-9_.-]+', key), 'VSIX property')
        require(key.casefold() != 'microsoft.visualstudio.code.prerelease', 'VSIX prerelease')
        require(key.casefold() not in ids, 'VSIX duplicate property')
        ids.add(key.casefold())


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
        stable_manifest(package.read('extension.vsixmanifest'), pin['version'])
        for name in ['package.json', 'changelog.md', 'dist/extension.js']:
            with (root / ('packaged-' + pathlib.Path(name).name)).open('xb') as stream:
                stream.write(package.read('extension/' + name))


if __name__ == '__main__':
    unpack(pathlib.Path(sys.argv[1]), json.loads(sys.argv[2]), json.loads(sys.argv[3]))
