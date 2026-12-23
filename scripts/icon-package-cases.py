"""In-memory archive checks. The fixture digests are never used by the command line."""
import hashlib
import io
import json
import runpy
import unittest
import zipfile

check = runpy.run_path("scripts/icon-package.py")["inspect"]
icon = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000400000003c0")
files = {"extension/f" + str(i): b"x" for i in range(290)}
files["extension/package.json"] = json.dumps(dict(
    publisher="intellsmi", name="comment-translate", version="3.1.1",
    main="./dist/extension", icon="icon.png")).encode()
files["extension/dist/extension.js"] = b"fixture"
files["extension/changelog.md"] = b"fixture"
files["extension.vsixmanifest"] = b"""<PackageManifest xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata><Identity Publisher="intellsmi" Id="comment-translate" Version="3.1.1"/>
<Icon>extension/icon.png</Icon><Properties><Property Id="example" Value="ok"/></Properties></Metadata>
<Assets><Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png"/></Assets>
</PackageManifest>"""


def digest(data):
    return hashlib.sha256(data).hexdigest()


def expected(data):
    entries = {k: digest(v) for k, v in data.items()}
    return digest(json.dumps(entries, sort_keys=True, separators=(",", ":")).encode())


def inspect(data, pinned, image=icon, mode=0o100644):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, value in {"extension/icon.png": image, **data}.items():
            info = zipfile.ZipInfo(name)
            info.external_attr = mode << 16
            z.writestr(info, value, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(out) as z:
        return check(z, digest(icon), pinned)


class PackageCases(unittest.TestCase):
    def test_contents(self):
        pin = expected(files)
        self.assertEqual(inspect(files, pin)["entrySha256"], digest(b"fixture"))
        self.assertRaises(ValueError, inspect, files, pin, icon + b"x")
        self.assertRaises(ValueError, inspect, dict(files, extra=b"x"), pin)
        self.assertRaises(ValueError, inspect, files | {"extension/f1": b"changed"}, pin)
        self.assertRaisesRegex(ValueError, "non-regular", inspect, files, pin, icon, 0o120777)

    def test_paths(self):
        for name in ("../x", "extension/ICON.PNG", "/absolute", "extension/./a", "x\\y"):
            changed = files.copy()
            changed[name] = changed.pop("extension/f1")
            self.assertRaisesRegex(ValueError, "path", inspect, changed, expected(changed))

    def test_manifests(self):
        for name in ("extension.vsixmanifest", "extension/package.json"):
            for value, replacement in [(b"icon.png", b"wrong.png"), (b"3.1.1", b"3.1.2")]:
                changed = files | {name: files[name].replace(value, replacement)}
                self.assertRaises(ValueError, inspect, changed, expected(changed))


if __name__ == "__main__":
    unittest.main()
