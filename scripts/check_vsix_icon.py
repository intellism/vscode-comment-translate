"""Verify the Marketplace icon in the built VSIX without extracting files."""
import json
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile
import zlib


def check_png(data):
    if len(data) < 33 or not data.startswith(b'\x89PNG\r\n\x1a\n') or struct.unpack_from('>I4s', data, 8) != (13, b'IHDR'):
        raise ValueError('invalid PNG signature or header')
    width, height = struct.unpack_from('>II', data, 16)
    if not (1 <= width <= 1024 and 1 <= height <= 1024):
        raise ValueError(f'{width}x{height} pixels, expected each dimension in 1..1024')

    # Accept only the non-interlaced RGBA8 layout we can validate completely.
    if data[24:29] != bytes([8, 6, 0, 0, 0]):
        raise ValueError('expected a non-interlaced RGBA8 PNG')
    pos = 8
    compressed = bytearray()
    while pos + 12 <= len(data):
        length, kind = struct.unpack_from('>I4s', data, pos)
        end = pos + 8 + length
        if end + 4 > len(data) or zlib.crc32(data[pos + 4:end]) != struct.unpack_from('>I', data, end)[0]:
            raise ValueError('truncated PNG or invalid CRC')
        if kind == b'IDAT':
            compressed.extend(data[pos + 8:end])
        elif kind == b'IEND':
            if length or end + 4 != len(data):
                raise ValueError('invalid PNG end')
            break
        elif pos != 8 and (not kind.isalpha() or kind[:1].isupper() or compressed):
            raise ValueError('unexpected PNG chunk')
        pos = end + 4
    else:
        raise ValueError('missing PNG end')

    stride = width * 4 + 1
    stream = zlib.decompressobj()
    rows = stream.decompress(compressed, stride * height + 1)
    if not stream.eof or stream.unused_data or len(rows) != stride * height or max(rows[::stride]) > 4:
        raise ValueError('invalid PNG scanlines')
    return width, height


def check_icon(archive, expected):
    names = archive.namelist()
    if len(set(name.casefold() for name in names)) != len(names):
        raise ValueError('duplicate VSIX entry')
    package = json.loads(archive.read('extension/package.json'))
    icon = package.get('icon') if isinstance(package, dict) else None
    manifest = ET.fromstring(archive.read('extension.vsixmanifest'))
    ns = {'v': 'http://schemas.microsoft.com/developer/vsx-schema/2011'}
    paths = [item.text for item in manifest.findall('v:Metadata/v:Icon', ns)]
    assets = manifest.findall('v:Assets/v:Asset[@Type="Microsoft.VisualStudio.Services.Icons.Default"]', ns)
    if (manifest.tag != '{' + ns['v'] + '}PackageManifest' or not icon or icon != expected
            or paths != ['extension/' + icon] or [a.get('Path') for a in assets] != paths):
        raise ValueError('inconsistent or missing manifest icon')
    return check_png(archive.read(paths[0]))


if __name__ == '__main__':
    try:
        with zipfile.ZipFile(sys.argv[1]) as package:
            width, height = check_icon(package, sys.argv[2])
        print(f'Verified VSIX icon {sys.argv[2]} ({width}x{height})')
    except (ValueError, KeyError, OSError, ET.ParseError, zipfile.BadZipFile, zlib.error) as error:
        sys.exit(f'Invalid VSIX icon: {error}')
