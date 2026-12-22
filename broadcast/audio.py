"""Offline Russian captions from a Windows DirectShow audio input."""

import ctypes
import functools
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
from contextlib import closing, contextmanager
from pathlib import Path


APP_DIR = Path(__file__).resolve().parent
MODEL_DIRNAME = "vosk-model-small-ru-0.22"
FULL_MODEL_FALLBACK = "Полная модель недоступна. Используется встроенная лёгкая модель."
FULL_MODEL_LOAD_TIMEOUT = 90
MODEL_MEMORY_RESERVE = 1536 * 1024 * 1024
SAMPLE_RATE = 16000
FRAME_BYTES = 1600
NO_CONSOLE = getattr(subprocess, "CREATE_NO_WINDOW", 0)

DIRECTSHOW_LINE = re.compile(r'^\[dshow[^\]]*\]\s*(.*)$')
AUDIO_LINE = re.compile(r'^"(.*)" \(audio\)$')
ALTERNATIVE_LINE = re.compile(r'^Alternative name "(.*)"$')


def _reference_dir():
    override = os.environ.get("VIFM_DEPENDENCIES_DIR") or os.environ.get("VIFM_TRANSCRIPT_DIR")
    if override:
        return Path(override).expanduser().resolve()
    local = APP_DIR.parent / "dependencies"
    return local if local.is_dir() else APP_DIR.parent.parent / "Transcript"


def _ffmpeg():
    for candidate in (APP_DIR / "ffmpeg.exe", _reference_dir() / "ffmpeg.exe"):
        if candidate.is_file():
            return str(candidate)
    installed = shutil.which("ffmpeg")
    if installed:
        return installed
    raise RuntimeError("FFmpeg не найден. Запустите портативную сборку или установите FFmpeg с DirectShow.")


def _windows_only():
    if os.name != "nt":
        raise RuntimeError("Захват аудио через DirectShow доступен в Windows.")


def list_devices():
    """Return capture inputs addressed by their DirectShow alternate names."""
    _windows_only()
    try:
        probe = subprocess.run(
            [_ffmpeg(), "-hide_banner", "-nostdin", "-f", "dshow", "-list_devices", "true", "-i", "dummy"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            creationflags=NO_CONSOLE,
            check=False,
            timeout=5,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("Windows не ответила на запрос списка аудиоустройств.") from exc
    except OSError as exc:
        raise RuntimeError("Не удалось запустить FFmpeg для поиска аудиоустройств.") from exc

    listing = probe.stderr.decode("utf-8", errors="replace")
    if "Unknown input format" in listing or "Unknown device format" in listing:
        raise RuntimeError("В этой сборке FFmpeg отсутствует поддержка DirectShow.")

    devices = []
    previous_audio = None
    for line in listing.splitlines():
        message = DIRECTSHOW_LINE.match(line)
        if not message:
            continue
        description = message.group(1).strip()
        alternate = ALTERNATIVE_LINE.fullmatch(description)
        if alternate and previous_audio is not None:
            previous_audio["id"] = alternate.group(1)
        previous_audio = None

        audio = AUDIO_LINE.fullmatch(description)
        if audio:
            name = audio.group(1)
            previous_audio = {"id": name, "name": name}
            devices.append(previous_audio)
    return list({device["id"]: device for device in devices}.values())


def _find_vosk():
    reference = _reference_dir()
    candidates = (
        APP_DIR / "native" / "vosk" / "libvosk.dll",
        reference / "native" / "vosk" / "libvosk.dll",
        reference / ".venv" / "Lib" / "site-packages" / "vosk" / "libvosk.dll",
    )
    library = next((candidate for candidate in candidates if candidate.is_file()), None)
    if library is None:
        raise RuntimeError("Библиотека Vosk не найдена. Проверьте содержимое портативной сборки.")
    model = next((root / MODEL_DIRNAME for root in (APP_DIR, reference)
                  if (root / MODEL_DIRNAME / "am" / "final.mdl").is_file()), None)
    if model is None:
        raise RuntimeError("Русская модель Vosk не найдена. Проверьте содержимое портативной сборки.")
    return library, model


@functools.lru_cache(maxsize=1)
def _load_vosk(library_path):
    try:
        with os.add_dll_directory(str(library_path.parent)):
            lib = ctypes.CDLL(str(library_path))
        pointer = ctypes.c_void_p
        char_pointer = ctypes.c_char_p
        prototypes = (
            ("set_log_level", None, (ctypes.c_int,)),
            ("model_new", pointer, (char_pointer,)),
            ("model_free", None, (pointer,)),
            ("recognizer_new", pointer, (pointer, ctypes.c_float)),
            ("recognizer_free", None, (pointer,)),
            ("recognizer_accept_waveform", ctypes.c_int, (pointer, char_pointer, ctypes.c_int)),
            ("recognizer_result", char_pointer, (pointer,)),
            ("recognizer_partial_result", char_pointer, (pointer,)),
            ("recognizer_final_result", char_pointer, (pointer,)),
        )
        for name, result, arguments in prototypes:
            function = getattr(lib, "vosk_" + name)
            function.argtypes = arguments
            function.restype = result
        lib.vosk_set_log_level(-1)
        return lib
    except (OSError, AttributeError) as exc:
        raise RuntimeError("Не удалось загрузить Vosk. Проверьте DLL в папке native/vosk.") from exc


def _model_location(path):
    # The Windows model loader opens files through the native narrow-path API.
    # An ASCII relative name also works when the portable app is in a Cyrillic directory.
    try:
        relative = os.path.relpath(path)
    except ValueError:
        relative = ""
    if relative and relative.isascii():
        return relative.encode("ascii")
    try:
        return str(path).encode("mbcs")
    except UnicodeEncodeError as exc:
        raise RuntimeError("Vosk не поддерживает символы в пути к модели. Запустите приложение из его папки.") from exc


def model_directory(value):
    path = Path(value)
    if not path.is_absolute():
        raise RuntimeError("Укажите полный путь к распакованной папке модели Vosk.")
    try:
        path = path.resolve(strict=True)
        features = (path / "conf/mfcc.conf").is_file() or (path / "conf/fbank.conf").is_file()
        graph = (path / "graph/HCLG.fst").is_file() or (
            (path / "graph/HCLr.fst").is_file() and (path / "graph/Gr.fst").is_file())
        if not ((path / "am/final.mdl").is_file() and (path / "conf/model.conf").is_file() and features and graph):
            raise RuntimeError("В папке не найдены файлы модели Vosk. Выберите папку с am, conf и graph.")
    except (OSError, ValueError) as exc:
        raise RuntimeError("Папка модели недоступна. Проверьте путь и распакуйте архив.") from exc
    return path


def check_model_directory(value):
    try:
        result = subprocess.run(
            _worker_command("check-model", value), stdin=subprocess.DEVNULL, capture_output=True,
            encoding="utf-8", creationflags=NO_CONSOLE, timeout=8,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("Папка модели не отвечает. Проверьте путь или распакуйте модель на локальный диск.") from exc
    except OSError as exc:
        raise RuntimeError("Не удалось проверить папку модели.") from exc
    if result.returncode:
        raise RuntimeError(result.stdout.strip() or "Не удалось проверить папку модели.")
    return result.stdout.strip()


def _open_recognizer(lib, path):
    model = lib.vosk_model_new(_model_location(path))
    if not model:
        raise RuntimeError("Не удалось открыть русскую модель Vosk.")
    try:
        recognition = lib.vosk_recognizer_new(model, SAMPLE_RATE)
        if not recognition:
            raise RuntimeError("Не удалось инициализировать распознавание Vosk.")
    except BaseException:
        lib.vosk_model_free(model)
        raise
    return model, recognition


@contextmanager
def _recognizer(full_model=None, emit=None):
    library_path, bundled_model = _find_vosk()
    lib = _load_vosk(library_path)
    active = "light"
    warning = ""
    if full_model:
        try:
            model, recognition = _open_recognizer(lib, model_directory(full_model))
            active = "full"
        except (OSError, RuntimeError):
            warning = FULL_MODEL_FALLBACK
    if active == "light":
        model, recognition = _open_recognizer(lib, bundled_model)
    try:
        if emit:
            emit("model", (active, warning))
        yield lib, recognition
    finally:
        lib.vosk_recognizer_free(recognition)
        lib.vosk_model_free(model)


def _pcm_frames(device, stop):
    try:
        process = subprocess.Popen(
            [_ffmpeg(), "-nostdin", "-loglevel", "error", "-f", "dshow", "-audio_buffer_size", "60",
             "-i", "audio=" + device, "-map", "0:a:0", "-ac", "1", "-ar", str(SAMPLE_RATE),
             "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            creationflags=NO_CONSOLE,
        )
    except OSError as exc:
        raise RuntimeError("Не удалось запустить захват звука через FFmpeg.") from exc

    packets = queue.Queue(maxsize=32)
    finished = threading.Event()

    def put(frame):
        while not finished.is_set():
            try:
                packets.put(frame, timeout=0.1)
                return
            except queue.Full:
                continue

    def read_pipe():
        try:
            while not finished.is_set():
                frame = process.stdout.read(FRAME_BYTES)
                if not frame:
                    break
                put(frame[:len(frame) // 2 * 2])
        except OSError:
            pass
        finally:
            put(None)

    reader = threading.Thread(target=read_pipe, name="vifm-pcm-reader", daemon=True)
    reader.start()
    try:
        deadline = time.monotonic() + 4
        while not stop.is_set():
            try:
                frame = packets.get(timeout=0.1)
            except queue.Empty:
                if time.monotonic() > deadline:
                    raise RuntimeError("Аудиоустройство не передаёт звук. Проверьте подключение и источник сигнала.")
                continue
            if stop.is_set():
                break
            if frame is None:
                raise RuntimeError("Захват звука прерван. Проверьте, доступно ли выбранное аудиоустройство.")
            if frame:
                deadline = time.monotonic() + 4
                yield frame
    finally:
        finished.set()
        if process.poll() is None:
            process.kill()
        process.wait()
        reader.join(timeout=1)
        process.stdout.close()


def _result(value, field):
    return json.loads(value or b"{}").get(field, "")


def _recognize(device_id, stop, emit, full_model=None):
    """Emit listening, changed partial text, final phrases, and peak levels in [0, 1]."""
    _windows_only()
    if stop.is_set():
        return
    if not any(device["id"] == device_id for device in list_devices()):
        raise RuntimeError("Выбранное аудиоустройство недоступно. Обновите список входов.")
    if stop.is_set():
        return

    with _recognizer(full_model, emit) as (lib, recognition):
        if stop.is_set():
            return
        with closing(_pcm_frames(device_id, stop)) as frames:
            listening = False
            last_partial = ""
            next_level_at = 0.0
            peak = 0
            for frame in frames:
                if not listening:
                    emit("listening", "")
                    listening = True
                peak = max(peak, max(abs(value) for value in memoryview(frame).cast("h")))
                now = time.monotonic()
                if now >= next_level_at:
                    emit("level", peak / 32768)
                    peak = 0
                    next_level_at = now + 0.1
                accepted = lib.vosk_recognizer_accept_waveform(recognition, frame, len(frame))
                if accepted < 0:
                    raise RuntimeError("Vosk не смог обработать входной аудиосигнал.")
                if accepted:
                    emit("final", _result(lib.vosk_recognizer_result(recognition), "text"))
                    last_partial = ""
                    continue
                partial = _result(lib.vosk_recognizer_partial_result(recognition), "partial")
                if partial != last_partial:
                    emit("partial", partial)
                    last_partial = partial
            if listening:
                emit("final", _result(lib.vosk_recognizer_final_result(recognition), "text"))


def _worker_command(*args):
    return [sys.executable, "-B", "-u", "-X", "utf8", str(Path(__file__).resolve()), *args]


def _model_memory_available():
    class MemoryStatus(ctypes.Structure):
        _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [
            (field, ctypes.c_uint64) for field in (
                "physical", "available_physical", "commit", "available_commit",
                "virtual", "available_virtual", "extended",
            )
        ]
    status = MemoryStatus()
    status.length = ctypes.sizeof(status)
    if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        return min(status.available_physical, status.available_commit)
    return None


def _full_model_worker(device_id, stop, emit, full_model):
    memory_warning = "Для полной модели не хватает свободной памяти. Используется встроенная лёгкая модель."
    available = _model_memory_available()
    if available is not None and available < MODEL_MEMORY_RESERVE:
        return memory_warning

    try:
        process = subprocess.Popen(
            _worker_command("recognize", device_id, full_model),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            encoding="utf-8", errors="replace", creationflags=NO_CONSOLE,
        )
    except OSError:
        return FULL_MODEL_FALLBACK

    messages = queue.Queue()

    def read_events():
        try:
            for line in process.stdout:
                messages.put(line)
        finally:
            messages.put(None)

    reader = threading.Thread(target=read_events, name="vifm-model-events", daemon=True)
    reader.start()
    deadline = time.monotonic() + FULL_MODEL_LOAD_TIMEOUT
    stop_deadline = None
    model_ready = False
    try:
        while True:
            now = time.monotonic()
            if stop.is_set():
                if stop_deadline is None:
                    stop_deadline = now + 1.5
                    try:
                        process.stdin.close()
                    except OSError:
                        pass
                if now >= stop_deadline:
                    return ""
            elif not model_ready:
                if now >= deadline:
                    return "Полная модель загружается слишком долго. Используется встроенная лёгкая модель."
                available = _model_memory_available()
                if available is not None and available < MODEL_MEMORY_RESERVE:
                    return memory_warning
            try:
                line = messages.get(timeout=0.1)
            except queue.Empty:
                continue
            if line is None:
                if stop.is_set():
                    return ""
                if not model_ready:
                    return FULL_MODEL_FALLBACK
                raise RuntimeError("Полная модель завершила работу. Запустите распознавание снова или выберите лёгкую.")
            event, value = json.loads(line)
            if event == "error":
                raise RuntimeError(value)
            if event == "model":
                model_ready = True
            emit(event, value)
    finally:
        if process.poll() is None:
            process.kill()
        process.wait()
        reader.join()
        process.stdout.close()
        process.stdin.close()


def recognize(device_id, stop, emit, full_model=None):
    """Keep the native full-model loader separate from the studio server."""
    _windows_only()
    if not full_model:
        _recognize(device_id, stop, emit)
        return
    if stop.is_set():
        return
    warning = _full_model_worker(device_id, stop, emit, full_model)
    if not warning or stop.is_set():
        return

    def emit_fallback(event, value):
        emit(event, ("light", warning) if event == "model" else value)

    _recognize(device_id, stop, emit_fallback)


if __name__ == "__main__":
    command, *args = sys.argv[1:]
    if command == "check-model":
        try:
            path = model_directory(args[0])
            _model_location(path)
        except RuntimeError as exc:
            print(exc)
            sys.exit(1)
        print(path)
    elif command == "recognize":
        stop = threading.Event()
        threading.Thread(target=lambda: (sys.stdin.read(1), stop.set()), daemon=True).start()

        def send(event, value):
            print(json.dumps([event, value], ensure_ascii=False), flush=True)

        try:
            _recognize(args[0], stop, send, args[1])
        except (OSError, RuntimeError) as exc:
            send("error", str(exc))
