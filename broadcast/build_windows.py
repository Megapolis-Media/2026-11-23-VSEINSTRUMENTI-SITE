"""Build the portable Windows x64 launcher and its offline server runtime."""

import argparse
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path


APP = Path(__file__).resolve().parent
PROJECT = APP.parent
MODEL = "vosk-model-small-ru-0.22"
WEBVIEW2_ASSEMBLIES = ("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")
VOSK_DLLS = ("libvosk.dll", "libgcc_s_seh-1.dll", "libstdc++-6.dll", "libwinpthread-1.dll")
PYTHON_EXTENSIONS = ("_ctypes.pyd", "_elementtree.pyd", "_socket.pyd", "libffi-8.dll",
                     "pyexpat.pyd", "select.pyd", "unicodedata.pyd", "zlib1.dll")
STDLIB_EXCLUDES = {"__pycache__", "ensurepip", "idlelib", "site-packages", "test",
                   "tests", "tkinter", "turtledemo", "venv"}
WEB_EXTENSIONS = {".avif", ".css", ".gif", ".html", ".ico", ".jpeg", ".jpg",
                  ".js", ".json", ".mjs", ".png", ".svg", ".txt", ".wav", ".webp", ".woff", ".woff2"}


def write_stdlib(destination, library_dir):
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as bundle:
        for directory, folders, filenames in os.walk(library_dir):
            folders[:] = sorted(name for name in folders if name not in STDLIB_EXCLUDES)
            for name in sorted(filenames):
                source = Path(directory) / name
                if source.suffix == ".py":
                    bundle.write(source, source.relative_to(library_dir))


def asset_files(folder):
    for source in sorted(folder.rglob("*")):
        relative = source.relative_to(folder)
        if any(part.startswith(".") for part in relative.parts) or source.is_symlink():
            continue
        if source.is_file() and source.suffix.lower() in WEB_EXTENSIONS:
            yield source


def webview2_files(sdk):
    assemblies = tuple(sdk / "lib" / "net462" / name for name in WEBVIEW2_ASSEMBLIES)
    loader = sdk / "runtimes" / "win-x64" / "native" / "WebView2Loader.dll"
    licenses = (sdk / "LICENSE.txt", sdk / "NOTICE.txt")
    missing = [str(file.relative_to(sdk)) for file in (*assemblies, loader, *licenses)
               if not file.is_file()]
    if missing:
        raise FileNotFoundError("Распакуйте пакет Microsoft.Web.WebView2 в --webview2-sdk. "
                                "Отсутствуют: " + ", ".join(missing))
    with loader.open("rb") as image:
        header = image.read(64)
        if len(header) != 64 or header[:2] != b"MZ":
            raise ValueError("WebView2Loader.dll не является Windows DLL.")
        image.seek(struct.unpack_from("<I", header, 60)[0])
        if image.read(4) != b"PE\0\0" or image.read(2) != struct.pack("<H", 0x8664):
            raise ValueError("Для сборки требуется WebView2Loader.dll для Windows x64.")
    return assemblies, loader, licenses


def write_payload(destination, dependencies, ffmpeg, webview2_licenses):
    python_home = Path(sys.base_prefix)
    python_version = f"python{sys.version_info.major}{sys.version_info.minor}"
    stdlib = destination.with_name(python_version + ".zip")
    write_stdlib(stdlib, python_home / "Lib")
    vosk = dependencies / "native" / "vosk"
    if not (vosk / "libvosk.dll").is_file():
        vosk = dependencies / ".venv" / "Lib" / "site-packages" / "vosk"
    model = dependencies / MODEL

    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED, compresslevel=5) as bundle:
        bundle.write(stdlib, stdlib.name, compress_type=zipfile.ZIP_STORED)
        bundle.writestr(python_version + "._pth", f"{stdlib.name}\nDLLs\n.\n")
        for name in ("python.exe", "python3.dll", python_version + ".dll",
                     "vcruntime140.dll", "vcruntime140_1.dll"):
            bundle.write(python_home / name, name)
        for name in PYTHON_EXTENSIONS:
            bundle.write(python_home / "DLLs" / name, "DLLs/" + name)

        for name in ("server.py", "audio.py", "nominee_import.py", "README.md"):
            bundle.write(APP / name, name)
        for source in asset_files(APP / "web"):
            bundle.write(source, source.relative_to(APP))

        for source in sorted(model.rglob("*")):
            if source.is_file():
                bundle.write(source, source.relative_to(dependencies))
        for name in VOSK_DLLS:
            bundle.write(vosk / name, "native/vosk/" + name)
        bundle.write(ffmpeg, "ffmpeg.exe")

        for license_file in webview2_licenses:
            bundle.write(license_file, "licenses/WebView2-" + license_file.name)
        bundle.write(python_home / "LICENSE.txt", "licenses/Python.txt")
        bundle.write(dependencies / "licenses" / "Apache-2.0.txt", "licenses/Apache-2.0.txt")
        ffmpeg_license = next(
            (parent / name for parent in (ffmpeg.parent, ffmpeg.parent.parent)
             for name in ("LICENSE", "LICENSE.txt", "COPYING.LGPLv2.1", "COPYING.GPLv3")
             if (parent / name).is_file()),
            None,
        )
        if ffmpeg_license is None:
            raise FileNotFoundError("Не найден файл лицензии рядом с дистрибутивом FFmpeg.")
        bundle.write(ffmpeg_license, "licenses/FFmpeg-LICENSE.txt")
        for name in ("README.txt", "HOW-TO-BUILD.txt"):
            notice = ffmpeg_license.parent / name
            if notice.is_file():
                bundle.write(notice, "licenses/FFmpeg-" + name)
        python_release = ".".join(str(part) for part in sys.version_info[:3])
        bundle.writestr(
            "licenses/THIRD_PARTY.txt",
            f"CPython {python_release}: https://github.com/python/cpython/tree/v{python_release}\n"
            "Vosk 0.3.45: https://github.com/alphacep/vosk-api/tree/v0.3.45\n"
            "Vosk Russian model: https://alphacephei.com/vosk/models\n"
            "FFmpeg runs as a separate process: https://ffmpeg.org/legal.html\n"
            "MinGW-w64 runtime from Vosk: https://github.com/mingw-w64/mingw-w64\n"
            "GCC Runtime Library Exception: https://www.gnu.org/licenses/gcc-exception-3.1.html\n",
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    default_dependencies = PROJECT / "dependencies"
    if not default_dependencies.is_dir():
        default_dependencies = PROJECT.parent / "Transcript"
    parser.add_argument("--dependencies-dir", "--transcript-dir", type=Path, default=default_dependencies,
                        help="Folder containing the Vosk model, DLLs and license")
    parser.add_argument("--ffmpeg", type=Path, default=shutil.which("ffmpeg"),
                        help="Windows FFmpeg executable with DirectShow and a license file")
    parser.add_argument("--webview2-sdk", type=Path, default=PROJECT / "dependencies" / "webview2",
                        help="Folder containing the extracted Microsoft.Web.WebView2 SDK")
    arguments = parser.parse_args()
    if os.name != "nt" or sys.version_info[:2] != (3, 13) or struct.calcsize("P") != 8:
        parser.error("Для сборки нужен CPython 3.13 x64 на Windows.")
    if not arguments.ffmpeg or not Path(arguments.ffmpeg).is_file():
        parser.error("Укажите FFmpeg с поддержкой DirectShow через --ffmpeg.")
    dependencies = arguments.dependencies_dir.resolve()
    ffmpeg = Path(arguments.ffmpeg).resolve()
    if not (dependencies / MODEL / "am" / "final.mdl").is_file():
        parser.error("Модель Vosk не найдена. Укажите папку ресурсов через --dependencies-dir.")
    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe"
    if not compiler.is_file():
        parser.error("Для сборки нужен компилятор C# из .NET Framework 4.")

    launcher = APP / "desktop" / "Launcher.cs"
    try:
        webview2_assemblies, webview2_loader, webview2_licenses = webview2_files(
            arguments.webview2_sdk.resolve()
        )
        versions = re.findall(r'(?m)^\[assembly:\s*AssemblyVersion\("([0-9]+\.[0-9]+\.[0-9]+)\.0"\)\]$',
                              launcher.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        parser.error(str(error))
    if len(versions) != 1:
        parser.error("В Launcher.cs укажите одну версию сборки в формате X.Y.Z.0.")
    executable = f"VI-FM-Studio-v{versions[0]}.exe"

    dist = PROJECT / "dist"
    dist.mkdir(exist_ok=True)
    icon = APP / "desktop" / "VI-FM-Studio.ico"
    brand_mark = APP / "desktop" / "VI-FM-Brand.png"
    with tempfile.TemporaryDirectory(dir=dist, prefix=".vifm-build-") as directory:
        work = Path(directory)
        payload = work / "runtime.zip"
        output = work / executable
        try:
            write_payload(payload, dependencies, ffmpeg, webview2_licenses)
        except FileNotFoundError as error:
            parser.error(str(error))
        subprocess.run(
            [str(compiler), "/nologo", "/target:winexe", "/platform:x64", "/optimize+",
             "/codepage:65001", "/utf8output", f"/out:{output}", f"/win32icon:{icon}",
             f"/resource:{payload},Vifm.Runtime",
             f"/resource:{icon},Vifm.Icon",
             f"/resource:{brand_mark},Vifm.BrandMark.png",
             *(f"/resource:{file},{file.name}" for file in (*webview2_assemblies, webview2_loader)),
             *(f"/reference:{file}" for file in webview2_assemblies),
             "/reference:System.Drawing.dll", "/reference:System.Windows.Forms.dll",
             "/reference:System.IO.Compression.dll", "/reference:System.IO.Compression.FileSystem.dll",
             "/reference:System.Web.Extensions.dll",
             str(launcher), str(APP / "desktop" / "StudioWindow.cs")],
            env=dict(os.environ, TMP=str(work), TEMP=str(work)),
            check=True,
        )
        output.replace(dist / executable)
    print(dist / executable)


if __name__ == "__main__":
    main()
