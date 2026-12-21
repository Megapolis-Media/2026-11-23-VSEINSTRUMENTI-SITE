"""Loopback controls and optional read-only LAN displays for ВИ FM."""

import argparse
import base64
import binascii
import copy
import errno
import ipaddress
import json
import os
import re
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
import zipfile
import zlib
from contextlib import ExitStack
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from itertools import cycle
from pathlib import Path
from urllib.parse import urlsplit

import audio
from nominee_import import parse_workbook


ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
LOOPBACK = "127.0.0.1"
MAX_PHOTO = 8 * 1024 * 1024
MAX_REQUEST = 11 * 1024 * 1024
MAX_WORKBOOK = 5 * 1024 * 1024
MAX_IMPORT_MANIFEST = 2 * 1024 * 1024
MAX_IMPORT = 1024 * 1024 * 1024
MAX_IMPORT_PHOTOS = 5000
PHOTO_NAME = re.compile(r"[0-9a-f]{32}\.(jpg|png|webp)")
IMPORT_PHOTO_NAME = re.compile(r"(.+)\.(?:jpe?g|png|webp)", re.IGNORECASE)
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".wav": "audio/wav",
}
DISPLAY_PAGES = {
    f"/display/{name}": "display.html" for name in ("captions", "nominees", "digits")
}
PAGES = {"/": "index.html", **DISPLAY_PAGES}
DISPLAY_ASSETS = {"display.css", "display.js", "favicon.svg", "digit-reveal.wav", "digit-clear.wav"}
ASSETS = DISPLAY_ASSETS | {"admin.css", "admin.js", "studio.webp"}
DISPLAY_CAPTION_FIELDS = ("visible", "text", "partial", "sequence", "variant", "source", "stream")
DIGIT_BACKGROUND_PREVIOUS_MIN_DB = -80
DIGIT_BACKGROUND_SCALE_OFFSET_DB = 40
DIGIT_BACKGROUND_MIN_DB = DIGIT_BACKGROUND_PREVIOUS_MIN_DB - DIGIT_BACKGROUND_SCALE_OFFSET_DB
DIGIT_BACKGROUND_DEFAULT_DB = -64
DIGIT_BACKGROUND_SCALE_VERSION = 2
CAPTION_VARIANTS = (1, 2, 3, 4, 5, 6, 7)
CAPTION_PAUSE_SECONDS = 10
CAPTION_TEST_PHRASES = (
    "Добрый вечер, коллеги! Сегодня вспоминаем самые яркие моменты года и знакомимся с героями нашего эфира.",
    "В студии ВИ FM уже готовы истории команд, которые весь год помогали друг другу и радовали клиентов.",
    "Через несколько минут мы объявим имена номинантов. Спасибо всем, кто присоединился к новогоднему эфиру!",
)
NOMINEES_PER_PAGE = 10


class ActionError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


def field(value, name, limit, required=False):
    if not isinstance(value, str) or len(value.strip()) > limit:
        raise ActionError(f"Поле «{name}» должно содержать до {limit} символов.")
    value = value.strip()
    if required and not value:
        raise ActionError(f"Заполните поле «{name}».")
    return value


def legacy_name_parts(name):
    parts = name.split()
    if not parts:
        return "", ""
    patronymic_endings = ("ович", "евич", "овна", "евна", "ична", "инична")
    if len(parts) == 3:
        if parts[1].casefold().endswith(patronymic_endings):
            return parts[0], parts[2]
        if parts[2].casefold().endswith(patronymic_endings):
            return parts[1], parts[0]
    return parts[0], " ".join(parts[1:])


def normalize_nominee(nominee):
    first, last = legacy_name_parts(nominee["name"])
    return {"firstName": first, "lastName": last, **nominee}


def nominee_block(nominee):
    return nominee.get("block") or nominee["category"]


def photo_bytes(value):
    if not isinstance(value, str):
        raise ActionError("Выберите фото в формате JPG, PNG или WebP.")
    try:
        data = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        raise ActionError("Не удалось прочитать фото.") from None
    if len(data) > MAX_PHOTO:
        raise ActionError("Размер фото должен быть до 8 МБ.")
    return data, photo_extension(data)


def photo_extension(data):
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "webp"
    raise ActionError("Выберите фото в формате JPG, PNG или WebP.")


def block_key(name):
    return unicodedata.normalize("NFC", name.strip()).casefold()


def name_key(name):
    return block_key(" ".join(name.split()))


def import_block_key(block):
    normalized = block_key(block)
    number = re.fullmatch(r"(?:блок\s+)?([0-9]+)(?:[.,]0+)?", normalized)
    return f'блок {number[1].lstrip("0") or "0"}' if number else normalized


def nominee_full_name(nominee):
    return f'{nominee["firstName"]} {nominee["lastName"]}'


def import_photo_files(photos, *, allow_empty=False):
    if not isinstance(photos, list) or len(photos) > MAX_IMPORT_PHOTOS or (not photos and not allow_empty):
        raise ActionError("Выберите папку «ФОТО» с вложенными папками блоков.")
    files = []
    for photo in photos:
        if not isinstance(photo, dict):
            raise ActionError("Не удалось прочитать список фотографий.")
        path = field(photo.get("path"), "Путь к фотографии", 340, required=True)
        parts = path.split("/")
        size = photo.get("size")
        filename = IMPORT_PHOTO_NAME.fullmatch(parts[-1])
        if (len(parts) != 3 or any(part in ("", ".", "..") or "\\" in part for part in parts)
                or not filename or type(size) is not int or size < 0):
            raise ActionError(f"Недопустимый файл «{path}».")
        stem = name_key(filename[1])
        if stem.isascii() and stem.isdecimal():
            stem = stem.lstrip("0") or "0"
        block = field(parts[1], "Папка блока", 85, required=True)
        files.append((path, size, (import_block_key(block), stem)))
    return files


def zip_photo_files(archive):
    entries = archive.infolist()
    if len(entries) > 2 * MAX_IMPORT_PHOTOS:
        raise ActionError("В ZIP слишком много файлов.")
    members = []
    for entry in entries:
        parts = entry.filename.split("/")
        if (entry.is_dir() or parts[0] == "__MACOSX" or parts[-1].startswith("._")
                or not IMPORT_PHOTO_NAME.fullmatch(parts[-1])):
            continue
        if any(part in ("", ".", "..") or "\\" in part or ":" in part for part in parts):
            raise ActionError(f'Некорректный путь к фото в ZIP «{entry.filename}».')
        members.append((entry, parts))
    if not members:
        raise ActionError("В ZIP нет фотографий JPG, PNG или WebP.")
    depths = {len(parts) for _, parts in members}
    if depths != {2} and (depths != {3} or len({parts[0] for _, parts in members}) != 1):
        raise ActionError("В ZIP разложите фото по папкам блоков, например Блок 1/Анна Волкова.jpg.")
    if sum(entry.file_size for entry, _ in members) > MAX_IMPORT:
        raise ActionError("Суммарный размер распакованных фото должен быть до 1 ГБ.")
    files = import_photo_files([{"path": "/".join(("ФОТО", *parts[-2:])), "size": entry.file_size}
                                for entry, parts in members])
    return files, [entry for entry, _ in members]


def import_rows(workbook):
    if not 0 < len(workbook) <= MAX_WORKBOOK:
        raise ActionError("Выберите Excel-файл .xlsx размером до 5 МБ.")
    try:
        return parse_workbook(workbook)
    except ValueError as exc:
        raise ActionError(str(exc)) from exc


def import_photo_key(nominee, photos):
    block = import_block_key(nominee_block(nominee))
    key = block, name_key(nominee_full_name(nominee))
    if key in photos:
        return key
    key = block, nominee.get("photoId")
    return key if key in photos else None


def import_plan(workbook, files):
    rows = import_rows(workbook)
    photos_by_key = {}
    for index, (_, _, key) in enumerate(files):
        photos_by_key.setdefault(key, []).append(index)
    matches = []
    errors = []
    used = {}
    for row in rows:
        key = import_photo_key(row, photos_by_key)
        choices = photos_by_key.get(key, [])
        photo_id = row.get("photoId")
        stem = photo_id if photo_id and (key is None or photo_id == key[1]) else nominee_full_name(row)
        label = f'Строка {row["row"]} · ФОТО/{row["block"]}/{stem}'
        if not choices:
            errors.append(f"{label} · фото не найдено.")
        elif len(choices) > 1:
            errors.append(f"{label} · найдено несколько файлов.")
        elif choices[0] in used:
            errors.append(f"{label} · это фото уже указано в строке {used[choices[0]]}.")
        elif not 0 < files[choices[0]][1] <= MAX_PHOTO:
            errors.append(f"{label} · размер фото должен быть от 1 байта до 8 МБ.")
        else:
            used[choices[0]] = row["row"]
            matches.append(choices[0])
    if errors:
        lines = errors[:12]
        if len(errors) > len(lines):
            lines.append(f"Ещё ошибок: {len(errors) - len(lines)}.")
        raise ActionError("\n".join(lines))
    if sum(files[index][1] for index in matches) + len(workbook) + MAX_IMPORT_MANIFEST + 4 > MAX_IMPORT:
        raise ActionError("Для одного импорта общий объём должен быть до 1 ГБ.")
    return rows, matches


def nominee_import_key(nominee):
    return (import_block_key(nominee_block(nominee)), name_key(nominee["firstName"]), name_key(nominee["lastName"]))


def match_import_catalog(rows, nominees):
    by_id = {item["photoId"]: item for item in nominees if item.get("photoId")}
    by_name = {}
    for item in nominees:
        by_name.setdefault(nominee_import_key(item), []).append(item)
    matches = []
    replaced_ids = set()
    seen = set()
    for row in rows:
        photo_id = row.get("photoId")
        name = nominee_import_key(row)
        key = name, photo_id
        if key in seen:
            raise ActionError(f'Строка {row["row"]}: карточка «{nominee_full_name(row)}» уже указана в таблице.')
        seen.add(key)
        previous = by_id.get(photo_id)
        if previous is None:
            candidates = by_name.get(name, [])
            if photo_id:
                # A legacy ID distinguishes people with the same name in one block.
                candidates = [item for item in candidates if not item.get("photoId")]
            if len(candidates) > 1:
                raise ActionError(f'Строка {row["row"]}: в каталоге несколько карточек «{nominee_full_name(row)}» '
                                  f'в блоке «{row["block"]}».')
            previous = next(iter(candidates), None)
        if previous:
            if previous["id"] in replaced_ids:
                raise ActionError(f'Строка {row["row"]}: карточка «{nominee_full_name(row)}» уже выбрана другой строкой.')
            replaced_ids.add(previous["id"])
        matches.append(previous)
    return matches, replaced_ids


def atomic_write(path, data):
    temp = path.with_suffix(".tmp")
    try:
        temp.write_bytes(data)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def test_caption_stream(stop, emit):
    emit("listening", "")
    intervals = (0.235, 0.19, 0.28, 0.22, 0.31)
    for phrase in cycle(CAPTION_TEST_PHRASES):
        words = phrase.split()
        for count in range(1, len(words)):
            if stop.is_set():
                return
            emit("partial", " ".join(words[:count]))
            if stop.wait(intervals[count % len(intervals)]):
                return
        emit("final", phrase)
        if stop.wait(1.85):
            return


class Studio:
    def __init__(self, directory):
        self.catalog_path = directory / "studio.json"
        self.media = directory / "photos"
        self.media.mkdir(parents=True, exist_ok=True)
        try:
            catalog = json.loads(self.catalog_path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            catalog = {}
        self.set_catalog([normalize_nominee(nominee) for nominee in catalog.get("nominees", [])])
        self.pending_photos = {(block, stem): url for block, stem, url in catalog.get("pendingPhotos", [])}
        photo_blocks = catalog.get("photoBlocks")
        self.photo_blocks = photo_blocks if isinstance(photo_blocks, dict) else {}
        self.preferred_device = catalog.get("device", "")
        background = catalog.get("digitBackground")
        if not isinstance(background, dict):
            background = {}
        current_scale = background.get("scaleVersion") == DIGIT_BACKGROUND_SCALE_VERSION
        minimum = DIGIT_BACKGROUND_MIN_DB if current_scale else DIGIT_BACKGROUND_PREVIOUS_MIN_DB
        default = DIGIT_BACKGROUND_DEFAULT_DB if current_scale else -24
        level = background.get("levelDb", default)
        if level is not None:
            if type(level) is not int or not minimum <= level <= 0:
                level = DIGIT_BACKGROUND_DEFAULT_DB
            elif not current_scale:
                level -= DIGIT_BACKGROUND_SCALE_OFFSET_DB
        self.digit_background = dict(enabled=background.get("enabled") is True, levelDb=level)
        saved_model = catalog.get("captionModel", "")
        self.caption_model = saved_model if isinstance(saved_model, str) else ""
        self.model_in_use = "selected" if self.caption_model else "light"
        self.model_warning = ""
        variant = catalog.get("captionVariant")
        if type(variant) is not int or variant not in CAPTION_VARIANTS:
            variant = 2
        self.condition = threading.Condition()
        self.device_lock = threading.Lock()
        self.model_lock = threading.Lock()
        self.devices = []
        self.version = 0
        self.nomination = None
        self.digits = []
        self.round = 0
        self.caption = dict(status="idle", visible=True, text="", partial="", sequence=0, variant=variant,
                            error="", device="", level=0, source="audio", stream=0)
        self.caption_word_count = 0
        self.caption_deadline = 0.0
        self.caption_timer = None
        self.worker = None
        self.worker_source = None
        self.restart_device = None
        self.stop_event = None
        self.closed = False

    def persist(self, nominees, device, *, caption_variant=None, caption_model=None, pending_photos=None,
                digit_background=None, photo_blocks=None):
        if caption_variant is None:
            caption_variant = self.caption["variant"]
        if caption_model is None:
            caption_model = self.caption_model
        if pending_photos is None:
            pending_photos = self.pending_photos
        if digit_background is None:
            digit_background = self.digit_background
        if photo_blocks is None:
            photo_blocks = self.photo_blocks
        data = json.dumps({"nominees": nominees, "device": device, "captionVariant": caption_variant,
                           "captionModel": caption_model,
                           "digitBackground": dict(digit_background, scaleVersion=DIGIT_BACKGROUND_SCALE_VERSION),
                           "pendingPhotos": [(*key, url) for key, url in pending_photos.items()],
                           "photoBlocks": photo_blocks},
                          ensure_ascii=False, indent=2).encode("utf-8")
        try:
            atomic_write(self.catalog_path, data)
        except OSError as exc:
            raise ActionError("Не удалось сохранить данные студии.", HTTPStatus.INTERNAL_SERVER_ERROR) from exc

    def changed(self):
        self.version += 1
        self.condition.notify_all()

    def set_catalog(self, nominees):
        self.nominees = nominees
        blocks = {}
        for nominee in nominees:
            subdivisions = blocks.setdefault(nominee_block(nominee), {})
            subdivisions.setdefault(nominee["category"], []).append(nominee)
        self.nomination_pages = {
            block: [(category, people[start : start + NOMINEES_PER_PAGE])
                    for category, people in subdivisions.items()
                    for start in range(0, len(people), NOMINEES_PER_PAGE)]
            for block, subdivisions in blocks.items()
        }

    def snapshot(self, *, display_only=False):
        with self.condition:
            state = dict(version=self.version, nomination=self.nomination, digits=self.digits,
                         round=self.round, caption=self.caption, digitBackground=self.digit_background)
            if display_only:
                state["caption"] = {field: self.caption[field] for field in DISPLAY_CAPTION_FIELDS}
            else:
                state.update(nominees=self.nominees, nomineesPerPage=NOMINEES_PER_PAGE,
                             nominationBlocks={block: len(pages) for block, pages in self.nomination_pages.items()},
                             preferredDevice=self.preferred_device,
                             captionModel=dict(path=self.caption_model, active=self.model_in_use,
                                               warning=self.model_warning))
            return copy.deepcopy(state)

    def is_active_photo(self, path):
        with self.condition:
            return self.nomination is not None and any(
                nominee["photo"] == path for nominee in self.nomination["nominees"]
            )

    def list_devices(self, refresh=True):
        with self.device_lock:
            with self.condition:
                if self.worker_source == "audio" or not refresh:
                    return self.devices
            try:
                devices = audio.list_devices()
            except (OSError, RuntimeError) as exc:
                raise ActionError(str(exc), HTTPStatus.SERVICE_UNAVAILABLE) from exc
            with self.condition:
                self.devices = devices
            return devices

    def find_nominee(self, id_):
        for nominee in self.nominees:
            if nominee["id"] == id_:
                return nominee
        raise ActionError("Карточка не найдена.", HTTPStatus.NOT_FOUND)

    def clean_photo(self, url):
        if not url or self.is_active_photo(url):
            return
        if url in self.pending_photos.values() or any(nominee["photo"] == url for nominee in self.nominees):
            return
        name = url.removeprefix("/media/")
        if PHOTO_NAME.fullmatch(name):
            try:
                (self.media / name).unlink(missing_ok=True)
            except OSError:
                pass

    def save_nominee(self, form):
        id_ = form.get("id")
        existing = self.find_nominee(id_) if id_ else None
        if "firstName" in form or "lastName" in form:
            first = field(form.get("firstName", ""), "Имя", 45, required=True)
            last = field(form.get("lastName", ""), "Фамилия", 45, required=True)
            name = f"{first} {last}"
        else:
            name = field(form.get("name", ""), "Имя и фамилия", 90, required=True)
            first, last = legacy_name_parts(name)
        details = form.get("details", existing.get("details", []) if existing else [])
        if not isinstance(details, list) or len(details) > 8:
            raise ActionError("В карточке может быть до восьми дополнительных строк.")
        values = []
        for detail in details:
            if not isinstance(detail, dict):
                raise ActionError("Проверьте дополнительные строки карточки.")
            label = field(detail.get("label", ""), "Название строки", 60)
            content = field(detail.get("text", ""), "Подпись", 180)
            if label or content:
                values.append({"label": label, "text": content})
        nominee = dict(id=existing["id"] if existing else uuid.uuid4().hex,
                       name=name, firstName=first, lastName=last,
                       category=field(form.get("category", ""), "Подразделение", 85, required=True),
                       role=field(form.get("role", ""), "Должность", 120),
                       details=values, photo=existing["photo"] if existing else "")
        block = field(form.get("block", existing.get("block", "") if existing else ""), "Блок", 85)
        if block:
            nominee["block"] = block
        if existing and "photoId" in existing:
            nominee["photoId"] = existing["photoId"]
        upload = form.get("photoData")
        uploaded = None
        if upload:
            raw, extension = photo_bytes(upload)
            uploaded = self.media / f"{uuid.uuid4().hex}.{extension}"
            try:
                atomic_write(uploaded, raw)
            except OSError as exc:
                raise ActionError("Не удалось сохранить фото.", HTTPStatus.INTERNAL_SERVER_ERROR) from exc
            nominee["photo"] = f"/media/{uploaded.name}"
        elif form.get("removePhoto") is True:
            nominee["photo"] = ""

        updated = [nominee if item["id"] == nominee["id"] else item for item in self.nominees]
        if not existing:
            updated.append(nominee)
        try:
            self.persist(updated, self.preferred_device)
        except ActionError:
            if uploaded:
                self.clean_photo(nominee["photo"])
            raise
        self.set_catalog(updated)
        if existing and existing["photo"] != nominee["photo"]:
            self.clean_photo(existing["photo"])
        return nominee["id"]

    def imported_records(self, rows):
        existing, replaced_ids = match_import_catalog(rows, self.nominees)
        block_labels = self.photo_blocks.copy()
        for item in self.nominees:
            block = nominee_block(item)
            block_labels.setdefault(import_block_key(block), block)
        records = []
        for row, previous in zip(rows, existing, strict=True):
            block = row["block"]
            record = {
                **(previous or {}),
                "id": previous["id"] if previous else uuid.uuid4().hex,
                "name": nominee_full_name(row),
                "firstName": row["firstName"], "lastName": row["lastName"],
                "block": block_labels.setdefault(import_block_key(block), block), "category": row["category"],
                "role": row["role"] or (previous.get("role", "") if previous else ""),
                "photo": previous["photo"] if previous else "",
            }
            if photo_id := row.get("photoId"):
                record["photoId"] = photo_id
            records.append(record)
        return records, replaced_ids

    def import_nominees(self, rows, photos, folder_labels=None):
        with self.condition:
            if self.closed:
                raise ActionError("Студия завершает работу.", HTTPStatus.SERVICE_UNAVAILABLE)
            records, replaced_ids = self.imported_records(rows) if rows else (self.nominees, set())
            uploaded = {key: f"/media/{file.name}" for key, file in photos.items()}
            photo_blocks = {**self.photo_blocks, **(folder_labels or {})}
            pending = {}
            replaced = []
            for (block, stem), url in self.pending_photos.items():
                key = import_block_key(block), stem
                if key in pending:
                    replaced.append(pending[key])
                pending[key] = url
            replaced.extend(pending[key] for key in uploaded if key in pending)
            pending.update(uploaded)
            used = set()
            matched = []
            for record in records:
                key = import_photo_key(record, uploaded)
                if key is None and rows and not record["photo"]:
                    key = import_photo_key(record, pending)
                if key is not None:
                    if key in used:
                        name = nominee_full_name(record)
                        raise ActionError(f'Фото «{name}» в блоке «{nominee_block(record)}» подходит к нескольким карточкам.')
                    used.add(key)
                    replaced.append(record["photo"])
                    record = {**record, "photo": pending[key]}
                matched.append(record)
            for key in used:
                del pending[key]
            updated = matched
            if rows:
                updated = [item for item in self.nominees if item["id"] not in replaced_ids] + matched
            if folder_labels:
                # The photo folders name the whole block, including cards still waiting for a photo.
                for index, item in enumerate(updated):
                    block = nominee_block(item)
                    label = folder_labels.get(import_block_key(block), block)
                    if label != block:
                        updated[index] = {**item, "block": label}
            inserted = []
            try:
                for photo in photos.values():
                    target = self.media / photo.name
                    photo.replace(target)
                    inserted.append(target)
                self.persist(updated, self.preferred_device, pending_photos=pending, photo_blocks=photo_blocks)
            except (ActionError, OSError) as exc:
                for target in inserted:
                    self.clean_photo(f"/media/{target.name}")
                if isinstance(exc, ActionError):
                    raise
                raise ActionError("Не удалось сохранить фотографии.", HTTPStatus.INTERNAL_SERVER_ERROR) from exc
            self.pending_photos = pending
            self.photo_blocks = photo_blocks
            self.set_catalog(updated)
            if self.nomination and folder_labels:
                previous = self.nomination["block"]
                label = folder_labels.get(import_block_key(previous), previous)
                if label != previous and label in self.nomination_pages:
                    self.nomination = {**self.nomination, "block": label, "pageCount": len(self.nomination_pages[label])}
            for photo in replaced:
                self.clean_photo(photo)
            self.changed()
            return {"state": self.snapshot(), "imported": len(rows), "uploadedPhotos": len(uploaded),
                    "linkedPhotos": len(used), "pendingPhotos": len(uploaded.keys() - used),
                    "missingPhotos": sum(not record["photo"] for record in matched) if rows else 0}

    def show_nomination(self, block, page, *, after_delete=False):
        if block not in self.nomination_pages:
            key = import_block_key(block)
            aliases = [label for label in self.nomination_pages if import_block_key(label) == key]
            if len(aliases) == 1:
                block = aliases[0]
        pages = self.nomination_pages.get(block, [])
        page_count = len(pages)
        if after_delete:
            if not page_count:
                self.hide_nomination()
                return
            page = min(page, page_count)
        elif not page_count:
            raise ActionError("Блок не найден.", HTTPStatus.NOT_FOUND)
        elif type(page) is not int or not 1 <= page <= page_count:
            raise ActionError(f"Выберите страницу от 1 до {page_count}.")
        category, nominees = pages[page - 1]
        visible_nominees = [
            dict(id=item["id"], name=" ".join(filter(None, (item["firstName"], item["lastName"]))),
                 role=item["role"], photo=item["photo"])
            for item in nominees
        ]
        self.set_nomination(dict(block=block, category=category, page=page, pageCount=page_count,
                                 nominees=visible_nominees))

    def set_nomination(self, nomination):
        previous = self.nomination
        self.nomination = nomination
        if previous:
            for nominee in previous["nominees"]:
                self.clean_photo(nominee["photo"])

    def hide_nomination(self):
        self.set_nomination(None)

    def delete_nominee(self, id_):
        nominee = self.find_nominee(id_)
        updated = [item for item in self.nominees if item is not nominee]
        self.persist(updated, self.preferred_device)
        self.set_catalog(updated)
        live = self.nomination
        if live and (live["block"] == nominee_block(nominee) or
                     any(item["id"] == id_ for item in live["nominees"])):
            self.show_nomination(live["block"], live["page"], after_delete=True)
        self.clean_photo(nominee["photo"])

    def available_device(self, device):
        return isinstance(device, str) and any(item["id"] == device for item in self.devices)

    def remember_device(self, device):
        if self.preferred_device != device:
            self.persist(self.nominees, device)
            self.preferred_device = device

    def clear_transcript(self, **fields):
        self.cancel_caption_timer()
        self.caption_word_count = 0
        self.caption.update(text="", partial="", error="", level=0, sequence=0,
                            stream=self.caption["stream"] + 1, **fields)

    def cancel_caption_timer(self):
        if self.caption_timer is not None:
            self.caption_timer.cancel()
            self.caption_timer = None

    def schedule_caption_expiry(self, delay):
        self.caption_timer = threading.Timer(delay, self.expire_caption)
        self.caption_timer.daemon = True
        self.caption_timer.start()

    def expire_caption(self):
        with self.condition:
            if self.caption_timer is not threading.current_thread():
                return
            remaining = self.caption_deadline - time.monotonic()
            if remaining > 0:
                self.schedule_caption_expiry(remaining)
            else:
                self.caption_timer = None
                self.caption.update(text="", partial="")
                self.changed()

    def update_transcript(self, value, *, final=False):
        count = len(value.split())
        # A retracted draft or a final confirmation of the same words does not extend the pause.
        if count > self.caption_word_count:
            self.caption_deadline = time.monotonic() + CAPTION_PAUSE_SECONDS
            if self.caption_timer is None:
                self.schedule_caption_expiry(CAPTION_PAUSE_SECONDS)
        self.caption_word_count = 0 if final else max(self.caption_word_count, count)
        if self.caption_timer is None:
            return
        if final:
            if count:
                self.caption.update(text=value, sequence=self.caption["sequence"] + 1)
            self.caption["partial"] = ""
        else:
            self.caption["partial"] = value

    def select_caption_model(self, path):
        path = field(path, "Путь к папке модели", 1024)
        if path.startswith('"') and path.endswith('"'):
            path = path[1:-1].strip()
        if not self.model_lock.acquire(blocking=False):
            raise ActionError("Папка модели уже проверяется.", HTTPStatus.CONFLICT)
        try:
            with self.condition:
                self.check_model_change()
            if path:
                try:
                    path = audio.check_model_directory(path)
                except RuntimeError as exc:
                    raise ActionError(str(exc)) from exc
            with self.condition:
                self.check_model_change()
                if path != self.caption_model:
                    self.persist(self.nominees, self.preferred_device, caption_model=path)
                    self.caption_model = path
                self.model_in_use = "selected" if path else "light"
                self.model_warning = ""
                self.changed()
                return {"state": self.snapshot(), "savedId": None}
        finally:
            self.model_lock.release()

    def check_model_change(self):
        if self.closed:
            raise ActionError("Студия завершает работу.", HTTPStatus.SERVICE_UNAVAILABLE)
        if self.worker_source == "audio":
            raise ActionError("Остановите распознавание, чтобы сменить модель.", HTTPStatus.CONFLICT)

    def start_worker(self, device):
        source = self.caption["source"]
        if source == "audio" and self.caption_model:
            self.model_in_use = "loading"
            self.model_warning = ""
        self.stop_event = threading.Event()
        self.clear_transcript(status="starting", device=device)
        self.worker_source = source
        self.worker = threading.Thread(target=self.capture,
                                       args=(source, device, self.stop_event, self.caption["stream"], self.caption_model),
                                       daemon=True)
        self.worker.start()

    def start_capture(self, device):
        if self.worker:
            raise ActionError("Поток уже запущен.", HTTPStatus.CONFLICT)
        if self.caption["source"] == "audio":
            if not self.available_device(device):
                raise ActionError("Выберите доступный аудиовход.")
            self.remember_device(device)
        else:
            device = ""
        self.start_worker(device)

    def stop_capture(self):
        self.restart_device = None
        if self.worker:
            self.caption.update(status="stopping", level=0)
            self.stop_event.set()

    def select_caption_source(self, source, device):
        if source not in ("audio", "test"):
            raise ActionError("Выберите аудиовход или тестовый поток.")
        if source == self.caption["source"]:
            return
        if self.caption["status"] == "stopping":
            raise ActionError("Дождитесь остановки текущего потока.", HTTPStatus.CONFLICT)

        restart = None
        if self.worker:
            if source == "test":
                restart = ""
            else:
                device = device or self.preferred_device
                if self.available_device(device):
                    self.remember_device(device)
                    restart = device
        self.clear_transcript(source=source, status="idle", device="")
        if self.worker:
            self.stop_capture()
            self.restart_device = restart

    def capture(self, source, device, stop, stream, full_model):
        error = ""

        def emit(event, value):
            with self.condition:
                if self.closed or stream != self.caption["stream"]:
                    return
                if event == "final":
                    self.update_transcript(value, final=True)
                elif stop.is_set():
                    return
                elif event == "model":
                    self.model_in_use, self.model_warning = value
                elif event == "listening":
                    self.caption["status"] = "listening"
                elif event == "partial" and self.caption["partial"] != value:
                    self.update_transcript(value)
                elif event == "level" and self.caption["level"] != value:
                    self.caption["level"] = value
                else:
                    return
                self.changed()

        try:
            if source == "test":
                test_caption_stream(stop, emit)
            elif full_model:
                audio.recognize(device, stop, emit, full_model)
            else:
                audio.recognize(device, stop, emit)
        except (OSError, RuntimeError) as exc:
            error = str(exc)
        except Exception as exc:
            print(f"Audio capture error: {exc!r}", file=sys.stderr, flush=True)
            error = ("Не удалось запустить тестовый поток." if source == "test"
                     else "Не удалось выполнить распознавание. Проверьте аудиовход.")
        finally:
            with self.condition:
                self.worker = None
                self.worker_source = self.stop_event = None
                restart, self.restart_device = self.restart_device, None
                if restart is not None and not self.closed:
                    self.start_worker(restart)
                else:
                    if stream != self.caption["stream"]:
                        error = ""
                    if self.model_in_use == "loading":
                        self.model_in_use = "selected"
                    self.caption.update(status="error" if error else "idle", error=error, partial="", level=0)
                self.changed()

    def action(self, form):
        command = form.get("action")
        if command == "caption.model":
            return self.select_caption_model(form.get("path"))
        with self.condition:
            if self.closed:
                raise ActionError("Студия завершает работу.", HTTPStatus.SERVICE_UNAVAILABLE)
            saved = None
            if command == "caption.start":
                self.start_capture(form.get("device"))
            elif command == "caption.stop":
                self.stop_capture()
            elif command == "caption.source":
                self.select_caption_source(form.get("source"), form.get("device"))
            elif command == "caption.toggle":
                self.caption["visible"] = not self.caption["visible"]
            elif command == "caption.variant":
                variant = form.get("variant")
                if type(variant) is not int or variant not in CAPTION_VARIANTS:
                    raise ActionError("Выберите одну анимацию или вариант «Все варианты».")
                if self.caption["variant"] != variant:
                    self.persist(self.nominees, self.preferred_device, caption_variant=variant)
                    self.caption["variant"] = variant
            elif command == "nominee.save":
                saved = self.save_nominee(form)
            elif command == "nominee.show":
                block = field(form.get("block", form.get("category", "")), "Блок", 85, required=True)
                self.show_nomination(block, form.get("page", 1))
            elif command == "nominee.hide":
                self.hide_nomination()
            elif command == "nominee.delete":
                self.delete_nominee(form.get("id"))
            elif command == "digit.add":
                digit = form.get("digit")
                if type(digit) is not int or not 0 <= digit <= 9:
                    raise ActionError("Введите цифру от 0 до 9.")
                if len(self.digits) == 3:
                    raise ActionError("Все три цифры уже в эфире. Очистите пул.", HTTPStatus.CONFLICT)
                self.digits.append(digit)
            elif command == "digit.clear":
                self.digits.clear()
                self.round += 1
            elif command in ("digit.background.enabled", "digit.background.level"):
                background = self.digit_background.copy()
                if command == "digit.background.enabled":
                    enabled = form.get("enabled")
                    if type(enabled) is not bool:
                        raise ActionError("Укажите, включён ли служебный фон.")
                    background["enabled"] = enabled
                else:
                    level = form.get("levelDb")
                    if "levelDb" not in form or (level is not None and
                            (type(level) is not int or not DIGIT_BACKGROUND_MIN_DB <= level <= 0)):
                        raise ActionError("Укажите уровень фона от −120 до 0 дБ или −∞.")
                    background["levelDb"] = level
                if background != self.digit_background:
                    self.persist(self.nominees, self.preferred_device, digit_background=background)
                    self.digit_background = background
            else:
                raise ActionError("Действие не найдено.", HTTPStatus.NOT_FOUND)
            self.changed()
            return {"state": self.snapshot(), "savedId": saved}

    def close(self):
        with self.condition:
            self.closed = True
            self.cancel_caption_timer()
            self.stop_capture()
            worker = self.worker
            self.condition.notify_all()
        if worker:
            worker.join(timeout=6)


class StudioServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port, studio, host=LOOPBACK, *, display_only=False):
        self.studio = studio
        self.display_only = display_only
        if display_only and os.name == "nt":
            # Ordinary listeners on Windows must not reuse a port held on this address.
            self.allow_reuse_address = False
        super().__init__((host, port), Request)


class Request(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def handle(self):
        try:
            super().handle()
        except (ConnectionError, TimeoutError):
            pass

    @property
    def allowed_hosts(self):
        host, port = self.server.server_address
        if self.server.display_only:
            return {f"{host}:{port}"}
        return {f"{host}:{port}", f"localhost:{port}"}

    def allowed(self):
        if self.headers.get("Host", "").lower() not in self.allowed_hosts:
            self.close_connection = True
            self.send_json({"error": "Используйте адрес, указанный в приложении."}, HTTPStatus.FORBIDDEN)
            return False
        return True

    def display_allowed(self, path):
        if path in DISPLAY_PAGES or path.removeprefix("/") in DISPLAY_ASSETS or path == "/api/events":
            return True
        return path.startswith("/media/") and self.server.studio.is_active_photo(path)

    def headers_for(self, status, content_type, length=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; "
                         "base-uri 'none'; frame-ancestors 'self'; form-action 'self'")
        if length is not None:
            self.send_header("Content-Length", str(length))
        else:
            self.send_header("Connection", "close")
        self.end_headers()

    def send_json(self, value, status=HTTPStatus.OK):
        body = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.headers_for(status, "application/json; charset=utf-8", len(body))
        self.wfile.write(body)

    def file(self, path):
        try:
            body = path.read_bytes()
        except (FileNotFoundError, IsADirectoryError):
            self.send_json({"error": "Файл не найден."}, HTTPStatus.NOT_FOUND)
            return
        self.headers_for(HTTPStatus.OK, TYPES[path.suffix], len(body))
        self.wfile.write(body)

    def do_GET(self):
        if not self.allowed():
            return
        path = urlsplit(self.path).path
        if self.server.display_only and not self.display_allowed(path):
            self.send_json({"error": "Страница не найдена."}, HTTPStatus.NOT_FOUND)
            return
        studio = self.server.studio
        try:
            if path in PAGES:
                self.file(WEB / PAGES[path])
            elif path.removeprefix("/") in ASSETS:
                self.file(WEB / path[1:])
            elif path.startswith("/media/") and PHOTO_NAME.fullmatch(path[7:]):
                self.file(studio.media / path[7:])
            elif path == "/api/state":
                self.send_json(studio.snapshot())
            elif path == "/api/devices":
                self.send_json({"devices": studio.list_devices()})
            elif path == "/api/events":
                self.events()
            else:
                self.send_json({"error": "Страница не найдена."}, HTTPStatus.NOT_FOUND)
        except ActionError as exc:
            self.send_json({"error": str(exc)}, exc.status)

    def do_POST(self):
        self.close_connection = True
        if not self.allowed():
            return
        if self.server.display_only:
            self.send_json({"error": "Управление доступно на компьютере студии."}, HTTPStatus.FORBIDDEN)
            return
        origins = {f"http://{host}" for host in self.allowed_hosts}
        origin = self.headers.get("Origin")
        if origin is not None and origin not in origins:
            self.send_json({"error": "Запрос отклонён."}, HTTPStatus.FORBIDDEN)
            return
        if self.path not in ("/api/action", "/api/nominees/import"):
            self.send_json({"error": "Страница не найдена."}, HTTPStatus.NOT_FOUND)
            return
        try:
            if self.path == "/api/nominees/import":
                self.send_json(self.receive_import())
                return
            if self.headers.get_content_type() != "application/json":
                raise ActionError("Ожидается запрос JSON.", HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_REQUEST:
                raise ActionError("Недопустимый размер запроса.", HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            self.connection.settimeout(12)
            form = json.loads(self.rfile.read(length))
            if not isinstance(form, dict):
                raise ActionError("Некорректный запрос.")
            if form.get("action") == "nominee.import.plan":
                encoded = form.get("workbook")
                if not isinstance(encoded, str):
                    raise ActionError("Выберите Excel-файл .xlsx.")
                workbook = base64.b64decode(encoded, validate=True)
                files = import_photo_files(form.get("photos"))
                _, matches = import_plan(workbook, files)
                self.send_json({"matches": matches})
            else:
                self.send_json(self.server.studio.action(form))
        except ActionError as exc:
            self.send_json({"error": str(exc)}, exc.status)
        except ValueError:
            self.send_json({"error": "Некорректный запрос."}, HTTPStatus.BAD_REQUEST)

    def read_import_bytes(self, length):
        data = self.rfile.read(length)
        if len(data) != length:
            raise ActionError("Загрузка прервалась. Выберите файлы и повторите импорт.")
        return data

    def receive_import(self):
        if self.headers.get_content_type() != "application/octet-stream":
            raise ActionError("Неподдерживаемый формат импорта.", HTTPStatus.UNSUPPORTED_MEDIA_TYPE)
        length = int(self.headers.get("Content-Length", "0"))
        if not 4 < length <= MAX_IMPORT:
            raise ActionError("Недопустимый размер загрузки.", HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
        self.connection.settimeout(30)
        # A length-prefixed JSON manifest, followed by the workbook and the selected files.
        manifest_size = int.from_bytes(self.read_import_bytes(4), "big")
        if not 0 < manifest_size <= min(MAX_IMPORT_MANIFEST, length - 4):
            raise ActionError("Некорректный список файлов.")
        manifest = json.loads(self.read_import_bytes(manifest_size))
        if not isinstance(manifest, dict):
            raise ActionError("Некорректный список файлов.")
        workbook_size = manifest.get("workbookSize")
        archive_size = manifest.get("archiveSize", 0)
        files = import_photo_files(manifest.get("photos"), allow_empty=True)
        if (type(workbook_size) is not int or not 0 <= workbook_size <= MAX_WORKBOOK or
                type(archive_size) is not int or archive_size < 0 or (archive_size and files) or
                4 + manifest_size + workbook_size + archive_size + sum(size for _, size, _ in files) != length):
            raise ActionError("Размер файлов не совпадает с заявленным.")
        if not workbook_size and not files and not archive_size:
            raise ActionError("Выберите таблицу Excel, ZIP с фото или папку «ФОТО».")
        workbook = self.read_import_bytes(workbook_size)
        if workbook and files:
            rows, matches = import_plan(workbook, files)
            if len(matches) != len(files):
                raise ActionError("В загрузке есть лишние фотографии. Повторите импорт.")
        else:
            rows = import_rows(workbook) if workbook else []

        studio = self.server.studio
        if not files and not archive_size:
            return studio.import_nominees(rows, {})
        try:
            with tempfile.TemporaryDirectory(prefix="import-", dir=studio.catalog_path.parent) as directory:
                if archive_size:
                    return self.receive_photo_archive(studio, rows, archive_size, Path(directory))
                images = (self.read_import_bytes(size) for _, size, _ in files)
                return self.store_import_photos(studio, rows, files, images, Path(directory))
        except OSError as exc:
            raise ActionError("Не удалось записать файлы импорта.", HTTPStatus.INTERNAL_SERVER_ERROR) from exc

    def receive_photo_archive(self, studio, rows, size, directory):
        with tempfile.TemporaryFile(dir=directory) as source:
            while size:
                chunk = self.read_import_bytes(min(size, 1024 * 1024))
                source.write(chunk)
                size -= len(chunk)
            source.seek(0)
            try:
                with zipfile.ZipFile(source) as archive:
                    files, members = zip_photo_files(archive)
                    images = (archive.read(member) for member in members)
                    return self.store_import_photos(studio, rows, files, images, directory, use_folder_labels=True)
            except (zipfile.BadZipFile, zipfile.LargeZipFile, RuntimeError, zlib.error, EOFError) as exc:
                raise ActionError("Не удалось распаковать ZIP. Проверьте архив и убедитесь, что у него нет пароля.") from exc

    def store_import_photos(self, studio, rows, files, images, directory, *, use_folder_labels=False):
        keys = set()
        labels = {}
        for path, size, key in files:
            if not 0 < size <= MAX_PHOTO:
                raise ActionError(f'«{path}» · размер фото должен быть от 1 байта до 8 МБ.')
            if key in keys:
                raise ActionError(f'«{path}» · в блоке есть несколько файлов с одним именем или ID фото.')
            keys.add(key)
            if use_folder_labels:
                label = path.split("/")[1].strip()
                if labels.setdefault(key[0], label) != label:
                    raise ActionError(f'Для блока «{label}» найдены папки с разными именами. Объедините их в одну.')
        staged = {}
        first_error = ""
        for (path, _, key), data in zip(files, images, strict=True):
            if first_error:
                continue
            try:
                extension = photo_extension(data)
            except ActionError:
                first_error = f"Не удалось прочитать фото «{path}». Подойдут JPG, PNG или WebP."
                continue
            target = directory / f"{uuid.uuid4().hex}.{extension}"
            target.write_bytes(data)
            staged[key] = target
        if first_error:
            raise ActionError(first_error)
        return studio.import_nominees(rows, staged, labels)

    def events(self):
        self.close_connection = True
        self.connection.settimeout(10)
        self.headers_for(HTTPStatus.OK, "text/event-stream; charset=utf-8")
        studio = self.server.studio
        last = -1
        while True:
            with studio.condition:
                studio.condition.wait_for(lambda: studio.closed or studio.version != last, timeout=7)
                if studio.closed:
                    return
                snapshot = None
                if studio.version != last:
                    snapshot = studio.snapshot(display_only=self.server.display_only)
            if snapshot is None:
                packet = b": keepalive\n\n"
            else:
                packet = ("data: " + json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"))
                          + "\n\n").encode("utf-8")
                last = snapshot["version"]
            self.wfile.write(packet)
            self.wfile.flush()


def display_address(value):
    try:
        address = ipaddress.IPv4Address(value)
    except ValueError:
        raise argparse.ArgumentTypeError("Выберите конкретный IPv4-адрес дисплеев.") from None
    if int(address) < 2**24 or address.is_multicast or address.is_reserved:
        raise argparse.ArgumentTypeError("Выберите конкретный IPv4-адрес дисплеев.")
    return str(address)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--display-host", type=display_address, default=LOOPBACK)
    parser.add_argument("--data-dir", type=Path,
                        default=Path(os.environ.get("VIFM_DATA_DIR", ROOT.parent / "data" / "vifm")))
    parser.add_argument("--parent-pipe", action="store_true")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("Порт должен быть от 0 до 65535.")
    studio = Studio(args.data_dir)
    try:
        server = StudioServer(args.port, studio)
    except OSError as exc:
        # Windows can report access denied for a port held with exclusive access.
        if exc.errno not in (errno.EADDRINUSE, errno.EACCES, 10048, 10013) or args.port == 0:
            raise
        server = StudioServer(0, studio)
    with server, ExitStack() as listeners:
        if args.display_host != LOOPBACK:
            try:
                displays = listeners.enter_context(
                    StudioServer(server.server_port, studio, args.display_host, display_only=True)
                )
            except OSError as exc:
                raise SystemExit(
                    f"Не удалось открыть дисплеи по адресу {args.display_host}:{server.server_port}. "
                    "Проверьте сетевой адаптер или выберите другой порт."
                ) from exc
            thread = threading.Thread(target=displays.serve_forever, kwargs={"poll_interval": 0.15}, daemon=True)
            thread.start()
            listeners.callback(thread.join)
            listeners.callback(displays.shutdown)
        if args.parent_pipe:
            def watch_parent():
                sys.stdin.readline()
                server.shutdown()

            threading.Thread(target=watch_parent, daemon=True).start()
        print(f"READY http://{LOOPBACK}:{server.server_port}", flush=True)
        try:
            server.serve_forever(poll_interval=0.15)
        except KeyboardInterrupt:
            pass
        finally:
            studio.close()


if __name__ == "__main__":
    main()
