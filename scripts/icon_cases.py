"""In-memory VSIX fixtures for the repository checks."""
import io
import json
import struct
import unittest
import zipfile
import zlib

from check_vsix_icon import check_icon


def png(width, height, pixels=None):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    header = struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)
    rows = zlib.compress(bytes((1 + 4 * width) * height) if pixels is None else pixels)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', rows) + chunk(b'IEND', b'')


def verify(data, icon='icon.png', path='extension/icon.png', asset='extension/icon.png'):
    with zipfile.ZipFile(io.BytesIO(), 'w') as archive:
        archive.writestr('extension/package.json', json.dumps({'icon': icon}))
        archive.writestr('extension.vsixmanifest', f'''
            <PackageManifest xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
              <Metadata><Icon>{path}</Icon></Metadata>
              <Assets><Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="{asset}"/></Assets>
            </PackageManifest>''')
        if data is not None:
            archive.writestr('extension/icon.png', data)
        check_icon(archive, 'icon.png')


class IconCases(unittest.TestCase):
    def test_limit(self):
        verify(png(1024, 1024))
        for size in [(1067, 1000), (1025, 1), (1, 1025), (0, 1)]:
            with self.subTest(size=size), self.assertRaisesRegex(ValueError, '1024'):
                verify(png(*size))

    def test_missing_or_corrupt(self):
        valid = png(1, 1)
        for data in [None, b'', b'not PNG', valid[:33], valid[:-1], valid[:-13] + b'X' + valid[-12:]]:
            with self.subTest(data=data), self.assertRaises((ValueError, KeyError)):
                verify(data)

    def test_declarations(self):
        for field in ['icon', 'path', 'asset']:
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'manifest'):
                verify(png(1, 1), **{field: 'other.png'})

    def test_bad_scanlines_with_valid_crc(self):
        for rows in [b'', bytes(4), bytes(6), b'\x05' + bytes(4)]:
            with self.subTest(rows=rows), self.assertRaisesRegex(ValueError, 'scanlines'):
                verify(png(1, 1, rows))


if __name__ == '__main__':
    unittest.main()
