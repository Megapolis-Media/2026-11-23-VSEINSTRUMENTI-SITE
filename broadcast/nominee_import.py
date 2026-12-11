"""Read the nominee table from the first worksheet of a local XLSX file."""

import posixpath
import re
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal
from io import BytesIO
from urllib.parse import unquote
from zlib import error as ZlibError


MAX_NOMINEES = 1000
MAX_XML_BYTES = 16 * 1024 * 1024
COLUMNS = {
    "Блок": ("block", 85),
    "Подразделение": ("category", 85),
    "Имя": ("firstName", 45),
    "Фамилия": ("lastName", 45),
    "ID фото": ("photoId", 64),
    "Должность": ("role", 120),
}
PHOTO_ID_COLUMN = "ID фото"
OPTIONAL_COLUMNS = {"Должность", PHOTO_ID_COLUMN}
CELL_REF = re.compile(r"([A-Z]+)[1-9][0-9]*")
ID_NUMBER = re.compile(r"\+?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?")


class _NoDoctype(ET.TreeBuilder):
    def doctype(self, name, pubid, system):
        raise ValueError("Недопустимый формат XML внутри файла Excel.")


def normalize_photo_id(value: str) -> str:
    value = value.strip()
    if len(value) <= 64 and ID_NUMBER.fullmatch(value):
        number = Decimal(value)
        if number > 0 and number.adjusted() < 64 and number == number.to_integral_value():
            return format(number.to_integral_value(), "f")
    raise ValueError("укажите целый положительный номер")


def _read_xml(archive, path):
    with archive.open(path) as stream:
        content = stream.read(MAX_XML_BYTES + 1)
    if len(content) > MAX_XML_BYTES:
        raise ValueError("Слишком большой лист или словарь строк в файле Excel.")
    return ET.fromstring(content, parser=ET.XMLParser(target=_NoDoctype()))


def _relationships(archive, source):
    folder, filename = posixpath.split(source)
    document = _read_xml(archive, posixpath.join(folder, "_rels", filename + ".rels"))
    relationships = {}
    for relation in document.findall("{*}Relationship"):
        if relation.get("TargetMode") == "External":
            continue
        target = unquote(relation.attrib["Target"])
        package_path = target.lstrip("/") if target.startswith("/") else posixpath.join(folder, target)
        relationships[relation.attrib["Id"]] = (
            relation.attrib["Type"].rsplit("/", 1)[-1],
            posixpath.normpath(package_path),
        )
    return relationships


def _rich_text(node):
    if node is None:
        return ""
    segments = node.findall("{*}t") + node.findall("{*}r/{*}t")
    return "".join(segment.text or "" for segment in segments)


def _sheet_and_strings(archive):
    package = _relationships(archive, "")
    workbook_path = next(path for kind, path in package.values() if kind == "officeDocument")
    workbook = _read_xml(archive, workbook_path)
    relationships = _relationships(archive, workbook_path)
    for sheet in workbook.findall("{*}sheets/{*}sheet"):
        relation_id = next((value for key, value in sheet.attrib.items() if key.endswith("}id")), "")
        kind, path = relationships.get(relation_id, ("", ""))
        if kind == "worksheet":
            worksheet = _read_xml(archive, path)
            break
    else:
        raise ValueError("В файле Excel нет листа с данными.")
    strings_path = next((path for kind, path in relationships.values() if kind == "sharedStrings"), None)
    strings = []
    if strings_path is not None:
        strings = [_rich_text(item) for item in _read_xml(archive, strings_path).findall("{*}si")]
    return worksheet, strings


def _cell_value(cell, strings):
    if cell is None:
        return ""
    kind = cell.get("t")
    if kind == "inlineStr":
        return _rich_text(cell.find("{*}is")).strip()
    value = (cell.findtext("{*}v") or "").strip()
    if kind == "s" and value:
        index = int(value) if value.isascii() and value.isdigit() and len(value) < 10 else -1
        if not 0 <= index < len(strings):
            raise ValueError("не удалось прочитать текст ячейки")
        return strings[index].strip()
    if kind in {"b", "e"} or (not value and cell.find("{*}f") is not None):
        raise ValueError("укажите текст или число вместо ошибочного значения или формулы")
    return value


def _column_index(reference):
    match = CELL_REF.fullmatch(reference)
    if match is None:
        raise ValueError("не удалось прочитать адрес ячейки")
    index = 0
    for letter in match[1]:
        index = index * 26 + ord(letter) - ord("A") + 1
    return index


def _row_cells(element):
    index = 0
    cells = {}
    for cell in element.findall("{*}c"):
        reference = cell.get("r")
        index = _column_index(reference) if reference else index + 1
        cells[index] = cell
    return cells


def _read_heading(cells, strings, number):
    lookup = {name.casefold(): name for name in COLUMNS}
    headings = {}
    nonempty = False
    for index, cell in cells.items():
        try:
            label = " ".join(_cell_value(cell, strings).split()).casefold()
        except ValueError as exc:
            raise ValueError(f"Строка {number}: {exc}.") from exc
        nonempty |= bool(label)
        name = lookup.get(label)
        if name is not None:
            if name in headings:
                raise ValueError(f"Строка {number}: заголовок «{name}» указан дважды.")
            headings[name] = index
    if not nonempty:
        return None
    missing = [f"«{name}»" for name in COLUMNS if name not in OPTIONAL_COLUMNS and name not in headings]
    if missing:
        raise ValueError(f"Строка {number}: нет столбцов {', '.join(missing)}.")
    return headings


def _read_nominees(worksheet, strings):
    headings = None
    people = []
    ids = {}
    for number, row in enumerate(worksheet.findall("{*}sheetData/{*}row"), start=1):
        number = int(row.get("r", number))
        cells = _row_cells(row)
        if headings is None:
            headings = _read_heading(cells, strings, number)
            continue
        values = {}
        for label, (key, limit) in COLUMNS.items():
            try:
                value = _cell_value(cells.get(headings.get(label)), strings)
            except ValueError as exc:
                raise ValueError(f"Строка {number}, «{label}»: {exc}.") from exc
            if len(value) > limit:
                raise ValueError(f"Строка {number}, «{label}»: не больше {limit} символов.")
            values[key] = value
        if not any(values.values()):
            try:
                nonempty = any(_cell_value(cell, strings) for index, cell in cells.items()
                               if index not in headings.values())
            except ValueError as exc:
                raise ValueError(f"Строка {number}: {exc}.") from exc
            if not nonempty:
                continue
        for label, (key, _) in COLUMNS.items():
            if label not in OPTIONAL_COLUMNS and not values[key]:
                raise ValueError(f"Строка {number}: заполните «{label}».")
        photo_id = values.pop("photoId")
        if photo_id:
            try:
                photo_id = normalize_photo_id(photo_id)
            except ValueError as exc:
                raise ValueError(f"Строка {number}, «{PHOTO_ID_COLUMN}»: {exc}.") from exc
            if photo_id in ids:
                raise ValueError(f"Строка {number}: ID фото {photo_id} уже указан в строке {ids[photo_id]}.")
            ids[photo_id] = number
            values["photoId"] = photo_id
        people.append({"row": number, **values})
        if len(people) > MAX_NOMINEES:
            raise ValueError(f"За один раз можно импортировать до {MAX_NOMINEES} участников.")
    if not people:
        raise ValueError("На первом листе Excel нет участников.")
    return people


def parse_workbook(data: bytes) -> list[dict]:
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            sheet, strings = _sheet_and_strings(archive)
        return _read_nominees(sheet, strings)
    except (zipfile.BadZipFile, ET.ParseError, KeyError, StopIteration, OSError, RuntimeError,
            NotImplementedError, ZlibError, EOFError) as exc:
        raise ValueError("Не удалось прочитать файл Excel. Укажите исправный файл .xlsx.") from exc
