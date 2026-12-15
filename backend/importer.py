"""Parser for Excel (.xlsx) and CSV/TSV portfolio transaction files."""

from __future__ import annotations

import csv
import io
import re
import unicodedata
from datetime import date, datetime
from typing import Any

from openpyxl import load_workbook

HEADER_ALIASES: dict[str, set[str]] = {
    "date": {"fecha", "date", "dia", "fecha operacion", "fecha de operacion"},
    "type": {"tipo", "type", "operacion", "movimiento", "accion", "side"},
    "symbol": {"ticker", "symbol", "simbolo", "activo", "emisora"},
    "market": {"mercado", "market", "bolsa", "exchange"},
    "shares": {"cantidad", "shares", "titulos", "acciones", "qty", "quantity"},
    "price": {"precio", "price", "precio unitario", "monto", "importe", "amount", "valor"},
    "currency": {"moneda", "currency", "divisa"},
    "fee": {"comision", "comisiones", "fee", "fees", "costo"},
    "notes": {"notas", "notes", "nota", "comentario", "comentarios", "descripcion"},
}

TYPE_MAP: dict[str, str] = {
    "compra": "BUY",
    "buy": "BUY",
    "c": "BUY",
    "venta": "SELL",
    "sell": "SELL",
    "v": "SELL",
    "dividendo": "DIVIDEND",
    "dividendos": "DIVIDEND",
    "dividend": "DIVIDEND",
    "div": "DIVIDEND",
    "deposito": "DEPOSIT",
    "deposit": "DEPOSIT",
    "aporte": "DEPOSIT",
    "aportacion": "DEPOSIT",
    "retiro": "WITHDRAWAL",
    "withdrawal": "WITHDRAWAL",
    "extraccion": "WITHDRAWAL",
}


def _norm_text(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", text)


def _parse_date(value: Any) -> str:
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()

    raw = str(value or "").strip()
    if not raw:
        raise ValueError("Fecha vacía")

    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%Y/%m/%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(raw, fmt).date().isoformat()
        except ValueError:
            continue

    raise ValueError(f"Formato de fecha no reconocido: {raw}")


def _parse_number(value: Any, default: float | None = None) -> float:
    if value is None or str(value).strip() == "":
        if default is not None:
            return default
        raise ValueError("Valor numérico vacío")
    if isinstance(value, (int, float)):
        return float(value)

    cleaned = str(value).strip()
    cleaned = re.sub(r"[^\d,.\-]", "", cleaned)
    if not cleaned:
        if default is not None:
            return default
        raise ValueError(f"Número inválido: {value}")

    # Handle European decimal comma vs US thousands comma
    if "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        # e.g. "12,50" -> "12.50"
        cleaned = cleaned.replace(",", ".")

    return float(cleaned)


def _decode_text(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _read_csv_rows(text: str) -> list[list[Any]]:
    sample = "\n".join(text.splitlines()[:10])
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    return [row for row in reader if any(str(cell).strip() for cell in row)]


def _read_xlsx_rows(raw_bytes: bytes) -> list[list[Any]]:
    wb = load_workbook(filename=io.BytesIO(raw_bytes), data_only=True, read_only=True)
    try:
        ws = wb.active
        rows: list[list[Any]] = []
        for row in ws.iter_rows(values_only=True):
            if any(cell is not None and str(cell).strip() != "" for cell in row):
                rows.append(list(row))
        return rows
    finally:
        wb.close()


def parse_transactions_data(
    content: bytes | str,
    filename: str = "import.csv",
) -> dict[str, Any]:
    """Parse an Excel (.xlsx) or CSV/TSV file or raw text into validated transaction dicts."""
    lower_name = filename.lower().strip()
    if isinstance(content, bytes):
        if lower_name.endswith((".xlsx", ".xlsm")):
            raw_rows = _read_xlsx_rows(content)
        else:
            raw_rows = _read_csv_rows(_decode_text(content))
    else:
        raw_rows = _read_csv_rows(content)

    if not raw_rows:
        return {
            "rows": [],
            "errors": [{"row": 0, "message": "El archivo está vacío."}],
            "total_rows": 0,
            "valid_count": 0,
            "error_count": 1,
            "detected_columns": {},
        }

    header_row = raw_rows[0]
    col_map: dict[str, int] = {}
    for idx, cell in enumerate(header_row):
        norm = _norm_text(cell)
        for canonical, aliases in HEADER_ALIASES.items():
            if norm in aliases and canonical not in col_map:
                col_map[canonical] = idx
                break

    missing_required = [k for k in ("date", "type", "price") if k not in col_map]
    if missing_required:
        return {
            "rows": [],
            "errors": [
                {
                    "row": 1,
                    "message": (
                        "No se reconocieron las columnas obligatorias "
                        f"({', '.join(missing_required)}). "
                        "Asegúrate de incluir encabezados como: Fecha, Tipo, Ticker, Cantidad, Precio."
                    ),
                }
            ],
            "total_rows": max(0, len(raw_rows) - 1),
            "valid_count": 0,
            "error_count": 1,
            "detected_columns": col_map,
        }

    parsed_rows: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []

    def get_cell(row: list[Any], key: str) -> Any:
        idx = col_map.get(key)
        if idx is None or idx >= len(row):
            return None
        return row[idx]

    for row_num, row in enumerate(raw_rows[1:], start=2):
        try:
            iso_date = _parse_date(get_cell(row, "date"))
            raw_type = _norm_text(get_cell(row, "type"))
            tx_type = TYPE_MAP.get(raw_type)
            if not tx_type:
                raise ValueError(f"Tipo desconocido: '{get_cell(row, 'type')}'")

            raw_symbol = str(get_cell(row, "symbol") or "").upper().strip()
            if tx_type in {"DEPOSIT", "WITHDRAWAL"}:
                symbol = "CASH"
            else:
                if not raw_symbol:
                    raise ValueError("Falta el Ticker del activo")
                symbol = raw_symbol

            if tx_type in {"BUY", "SELL"}:
                shares = _parse_number(get_cell(row, "shares"))
                if shares <= 0:
                    raise ValueError("La cantidad debe ser mayor que 0")
            else:
                shares = _parse_number(get_cell(row, "shares"), default=0.0)

            price = _parse_number(get_cell(row, "price"))
            if price <= 0:
                raise ValueError("El precio/monto debe ser mayor que 0")

            fee = _parse_number(get_cell(row, "fee"), default=0.0)
            currency = str(get_cell(row, "currency") or "USD").upper().strip() or "USD"
            notes = str(get_cell(row, "notes") or "").strip()
            market = str(get_cell(row, "market") or "").strip()
            if market and not notes:
                notes = f"Mercado: {market}"

            parsed_rows.append(
                {
                    "date": iso_date,
                    "type": tx_type,
                    "symbol": symbol,
                    "shares": round(shares, 8),
                    "price": round(price, 8),
                    "fee": round(max(0.0, fee), 8),
                    "currency": currency,
                    "notes": notes,
                }
            )
        except Exception as exc:
            errors.append({"row": row_num, "message": str(exc)})

    return {
        "rows": parsed_rows,
        "errors": errors,
        "total_rows": len(raw_rows) - 1,
        "valid_count": len(parsed_rows),
        "error_count": len(errors),
        "detected_columns": col_map,
    }
